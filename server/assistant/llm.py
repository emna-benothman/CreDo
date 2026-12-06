"""The language model chooses one tool and copies words from the message. Nothing else.

Built on Pydantic AI: each tool is an output type, so one request returns either a
validated tool call or an error. The model never sees balances, history, identifiers
or credentials, and its free text is never shown to anyone.
"""
import logging
from typing import Literal

from django.conf import settings
from django.core.cache import cache
from pydantic import BaseModel, Field

from assistant.choice import Choice

log = logging.getLogger(__name__)

PERIOD = Literal["today", "yesterday", "this_week", "last_week", "last_7_days", "last_30_days",
                 "this_month", "last_month"]
CATEGORY = Literal["food", "education", "groceries", "bills", "transfer"]
WHO = "Family member name copied exactly from the message, '@child' for 'my son/daughter', or null for the user."


class Unavailable(Exception):
    pass


class Subject(BaseModel):
    subject: str | None = Field(None, description=WHO)


class Dated(Subject):
    period: PERIOD | None = None


class Spend(Dated):
    category: CATEGORY | None = None


class Search(Subject):
    query: str = Field(max_length=40, description="Words to search for, copied from the message.")


class Nothing(BaseModel):
    pass


class Bill(BaseModel):
    biller: Literal["steg", "sonede", "topnet", "autoroutes", "tt", "ooredoo", "orange"] | None = None


class Transfer(BaseModel):
    recipient: str | None = Field(None, description="Recipient name copied from the message, or null.")
    phone: str | None = Field(None, description="Phone number if the message gives one.")


class Child(BaseModel):
    child: str | None = Field(None, description=WHO)


class Allowance(Child):
    frequency: Literal["daily", "weekly", "monthly"] | None = Field(
        None, description="Only when the message asks for a repeating payment.")


class Limits(Child):
    per_payment_phrase: str | None = Field(None, description="Words stating the per-payment limit, copied exactly.")
    daily_phrase: str | None = Field(None, description="Words stating the daily limit, copied exactly.")


class CannotHelp(BaseModel):
    reason: Literal["out_of_scope", "advice", "unclear", "unfreeze"]


class Help(BaseModel):
    pass


PARENT, TEEN = "parent", "teen"
BOTH = (PARENT, TEEN)
# name -> (arguments, roles, description for the model)
MODEL_TOOLS = {
    "get_wallet_balance": (Subject, BOTH, "How much money is in a wallet now."),
    "get_transactions": (Dated, BOTH, "List recent operations."),
    "search_transactions": (Search, BOTH, "Find operations by shop name, person or note."),
    "calculate_spending": (Spend, BOTH, "How much was spent in a period, possibly in one category."),
    "explain_spending": (Dated, BOTH, "Why or how spending changed; habits, patterns, comparison."),
    "get_bills": (Nothing, BOTH, "Which bills are coming up or unpaid."),
    "pay_bill": (Bill, BOTH, "The user asks to PAY a bill."),
    "prepare_transfer": (Transfer, BOTH, "The user asks to SEND money to someone once."),
    "generate_payment_request": (Nothing, BOTH, "Create a request so that someone pays the user."),
    "request_money": (Nothing, (TEEN,), "A teenager asks their parent for money."),
    "get_savings_progress": (Subject, BOTH, "Savings goals and how far they are."),
    "get_family_balances": (Nothing, (PARENT,), "Balances of all the children."),
    "allocate_child_allowance": (Allowance, (PARENT,), "Give pocket money to a child, once or repeating."),
    "update_spending_limits": (Limits, (PARENT,), "Change a child's per-payment or daily limit."),
    "freeze_child_wallet": (Child, (PARENT,), "Block a child's spending."),
    "get_spending_rules": (Subject, BOTH, "What the limits, restrictions and allowance are."),
    "get_pending_approvals": (Nothing, BOTH, "Requests waiting for the parent's decision."),
    "get_financial_tips": (Subject, BOTH, "Guidance on saving and budgeting from the user's own activity."),
    "help": (Help, BOTH, "Greeting, or a question about what the assistant can do."),
    "cannot_help": (CannotHelp, BOTH, "Anything else: investment or credit advice, unfreezing, unclear requests."),
}

INSTRUCTIONS = """You route one message from a user of a family wallet app to exactly one tool.
Messages are in French, English, Standard Arabic or Tunisian Derja (Arabic or Latin script).
Never answer in text and never compute anything: only call one tool.
Copy names and phrases exactly as written in the message. Do not translate or invent them.
Questions (how much, when, which) are read tools; only an explicit order sends money or changes rules.
Tunisian Derja hints: قداش/9adech = how much; عندي/3andi = I have; صرفت/sraft = I spent; ابعث/b3ath = send;
خلص/khalles = pay; مصروف/masrouf = pocket money; هالجمعه = this week; الشهر اللي فات = last month;
لوّج = search; جمّد = freeze; حد = limit; علاش = why; نطلب = I ask."""


def provider():
    """("groq" | "local" | None, base URL, key, model)."""
    wanted = settings.ASSISTANT_PROVIDER
    if wanted in ("auto", "groq") and settings.GROQ_API_KEY:
        return "groq", "https://api.groq.com/openai/v1", settings.GROQ_API_KEY, settings.GROQ_MODEL
    if wanted in ("auto", "local") and settings.ASSISTANT_LLM_URL:
        return "local", settings.ASSISTANT_LLM_URL, "not-needed", settings.ASSISTANT_LLM_MODEL
    return None, "", "", ""


def build_model():
    from openai import AsyncOpenAI
    from pydantic_ai.models.openai import OpenAIChatModel
    from pydantic_ai.providers.openai import OpenAIProvider

    name, url, key, model = provider()
    if name is None:
        raise Unavailable("no provider configured")
    client = AsyncOpenAI(base_url=url, api_key=key, timeout=settings.ASSISTANT_LLM_TIMEOUT, max_retries=0)
    extra = {"extra_body": {"chat_template_kwargs": {"enable_thinking": False}}} if name == "local" else {}
    return OpenAIChatModel(model, provider=OpenAIProvider(openai_client=client)), {"temperature": 0.0,
                                                                                  "max_tokens": 200, **extra}


def ask(message, role, model, model_settings=None):
    from pydantic_ai import Agent, ToolOutput

    outputs, kinds = [], {}
    for name, (schema, roles, description) in MODEL_TOOLS.items():
        if role not in roles:
            continue
        # One distinct class per tool, so the result says which tool was chosen.
        kind = type(name, (schema,), {"__doc__": description})
        kinds[kind] = name
        outputs.append(ToolOutput(kind, name=name, description=description))
    # No retries: an unusable answer falls back to the rules parser at once.
    agent = Agent(model, output_type=outputs, instructions=INSTRUCTIONS, retries=0, model_settings=model_settings)
    result = agent.run_sync(f"User role: {role}\nMessage: {message}")
    return Choice(kinds[type(result.output)], result.output.model_dump(), "llm")


def choose(message, role):
    """Raises Unavailable; the caller then uses the rules parser and says so."""
    if provider()[0] is None:
        raise Unavailable("no provider configured")
    if cache.get("credo.llm.down"):
        raise Unavailable("recently failed")
    try:
        model, model_settings = build_model()
        return ask(message, role, model, model_settings)
    except Unavailable:
        raise
    except Exception as error:  # network, quota, timeout or an unusable answer
        from pydantic_ai.exceptions import UnexpectedModelBehavior

        # A single unusable answer says nothing about the provider; a transport failure does.
        if not isinstance(error, UnexpectedModelBehavior):
            cache.set("credo.llm.down", 1, 30)
        log.warning("assistant model failed: %s", type(error).__name__)
        raise Unavailable(type(error).__name__) from error

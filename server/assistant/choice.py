"""What was understood: one tool and the words that fill it. Both the rules parser and the
language model produce this; neither produces figures or sentences."""
from dataclasses import dataclass, field


@dataclass
class Choice:
    tool: str
    args: dict = field(default_factory=dict)
    engine: str = "rules"

import pytest
from django.core.cache import cache

from payments.management.commands.seed_demo import reference_data
from tests import helpers


@pytest.fixture(autouse=True)
def clean_throttles():
    cache.clear()
    yield
    cache.clear()


@pytest.fixture(autouse=True)
def offline_assistant(settings):
    """Tests are deterministic: no model server, no external service, unless a test asks."""
    settings.ASSISTANT_PROVIDER = "rules"
    settings.GROQ_API_KEY = ""
    settings.AZURE_SPEECH_KEY = ""


@pytest.fixture
def catalogue(db):
    reference_data()


@pytest.fixture
def parent(catalogue):
    return helpers.register()


@pytest.fixture
def teen(parent):
    return helpers.add_teen(parent)


@pytest.fixture
def stranger(catalogue):
    """A second, unrelated family."""
    return helpers.register(login="55 999 888", name="Karim")

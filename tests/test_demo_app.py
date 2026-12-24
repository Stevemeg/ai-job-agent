"""The whole Streamlit app (backend/ui/app.py) without a database: the demo.
It has no login, so it must have no way to the agent's applications.

Streamlit is skipped per test (see test_jobs_view.py)."""
import json
from pathlib import Path

import pytest

from backend.database import corpus

UI = Path(__file__).resolve().parents[1] / "backend" / "ui"
TABS = ["Overview", "Skills", "Skill Gaps", "Suggestions", "Career Paths", "Jobs (120)", "Tracker"]


@pytest.fixture
def demo(monkeypatch, tmp_path, profile):
    pytest.importorskip("streamlit")
    from streamlit.testing.v1 import AppTest
    import backend.config as config
    from backend.ui.views import jobs, landing, tracker
    for name in ("DATABASE_URL", "DB_HOST"):
        monkeypatch.delenv(name, raising=False)
    profile_file, ranked_file = tmp_path / "profile.json", tmp_path / "ranked.json"
    profile_file.write_text(json.dumps(profile), encoding="utf-8")
    for module in (config, landing):
        monkeypatch.setattr(module, "PROFILE_FILE", profile_file)
    for module in (config, jobs, tracker):
        monkeypatch.setattr(module, "RANKED_FILE", ranked_file)
    monkeypatch.setattr(corpus, "JOBS_FILE", tmp_path / "jobs.json")      # so: the sample
    return AppTest.from_file(str(UI / "app.py"), default_timeout=60)


def test_the_demo_goes_from_the_start_to_its_tabs(demo):
    demo.run()
    assert not demo.exception and not demo.tabs
    start = next(b for b in demo.button if b.label == "Continue with previously analyzed resume")
    start.click().run()
    assert not demo.exception, demo.exception
    assert [t.label for t in demo.tabs] == TABS
    text = "\n".join(m.value for m in demo.markdown)
    assert "Resume Health Score" in text and "No job rankings yet" in text
    assert "isn't reachable" in text                       # the tracker, without a database


def test_a_test_without_a_database_cannot_reach_a_real_one():
    """db.py's default address is the Compose database of whoever runs this."""
    from sqlalchemy.engine import make_url
    from backend.database import db
    assert make_url(db._build_db_url()).port == 1
    assert db._engine is None


def test_nothing_in_it_reaches_the_agent():
    """Approving needs the web app's login. This app has none."""
    for path in UI.rglob("*.py"):
        assert "agent" not in {word for line in path.read_text(encoding="utf-8").splitlines()
                               if line.lstrip().startswith(("import ", "from "))
                               for word in line.replace(".", " ").split()}, path

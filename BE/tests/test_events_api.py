"""이용 통계 API — 정해진 이벤트만 받고 조회는 관리자만."""
import uuid

from app.db.database import SessionLocal
from app.models.user import User
from app.routers import events


def _signup(client):
    s = uuid.uuid4().hex[:8]
    email = f"e_{s}@example.com"
    r = client.post("/users/signup", json={"email": email, "password": "abc12345", "nickname": f"e_{s}"})
    return email, {"Authorization": f"Bearer {r.json()['access_token']}"}


def test_known_event_counts_and_unknown_is_rejected(client):
    events._limit._hits.clear()
    events._limit._all.clear()
    assert client.post("/api/events", json={"name": "trip_created"}).status_code == 204
    assert client.post("/api/events", json={"name": "trip_created"}).status_code == 204
    assert client.post("/api/events", json={"name": "anything_else"}).status_code == 422


def test_summary_requires_admin(client):
    assert client.get("/api/events/summary").status_code in (401, 403)
    email, headers = _signup(client)
    assert client.get("/api/events/summary", headers=headers).status_code == 403
    with SessionLocal() as db:
        db.query(User).filter(User.email == email).update({"is_admin": True})
        db.commit()
    assert client.get("/api/events/summary", headers=headers).status_code == 200


def test_generation_events_are_accepted(client):
    events._limit._hits.clear()
    events._limit._all.clear()
    for name in ("trip_generate_start", "trip_generate_done", "trip_generate_fail"):
        assert client.post("/api/events", json={"name": name}).status_code == 204


def test_every_event_name_the_screen_sends_is_accepted():
    """화면 코드의 trackEvent('…') 이름이 모두 서버 허용 목록에 있어야 한다(없으면 422로 조용히 버려진다)."""
    import re
    import typing
    from pathlib import Path

    allowed = set(typing.get_args(events.EventName))
    js_dir = Path(__file__).resolve().parents[2] / "FE" / "js"
    sent = set()
    for f in js_dir.glob("*.js"):
        sent |= set(re.findall(r"trackEvent\(\s*'([a-z0-9_]+)'", f.read_text(encoding="utf-8")))
    sent |= {"useful_yes", "useful_maybe", "useful_no"}          # trackEvent(`useful_${choice}`)
    assert sent, "화면 코드에서 이벤트 이름을 찾지 못했어요"
    missing = sorted(sent - allowed)
    assert not missing, f"서버가 받지 않는 이벤트: {missing}"
    assert all(len(n) <= 40 for n in allowed)                     # event_counts.name 길이


def test_event_names_carry_no_free_text(client):
    events._limit._hits.clear()
    events._limit._all.clear()
    assert client.post("/api/events", json={"name": "affiliate_link_clicked"}).status_code == 204
    # 이름 외의 값(일정·의견 원문)은 받지 않는다 — 모델에 없는 필드는 저장되지 않는다
    r = client.post("/api/events", json={"name": "feedback_submitted", "content": "의견 원문"})
    assert r.status_code == 204
    from app.models.event_count import EventCount
    assert {c.name for c in EventCount.__table__.columns} == {"day", "name", "count"}

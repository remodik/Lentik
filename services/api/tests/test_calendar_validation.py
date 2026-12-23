"""Регресс на валидацию параметров календаря и времени событий.

Требует живой Postgres (см. conftest). До фикса невалидные year/month
(month=13/0, year вне 1..9999) доходили до monthrange()/datetime() и падали в
неотловленный 500; теперь границы валидирует FastAPI (Query) → 422.
"""

from __future__ import annotations

from datetime import UTC, datetime

import pytest

from app.models.calendar_event import CalendarEvent

from .conftest import auth, make_family, make_user, token_for

pytestmark = pytest.mark.asyncio(loop_scope="session")


@pytest.mark.parametrize("query", ["year=2026&month=13", "year=2026&month=0", "year=0&month=6"])
async def test_calendar_invalid_year_month_returns_422(db, client, query):
    owner = await make_user(db, f"owner_cal_{abs(hash(query)) % 10000}")
    family = await make_family(db, owner)

    resp = await client.get(
        f"/families/{family.id}/calendar?{query}",
        headers=auth(token_for(owner)),
    )
    assert resp.status_code == 422, resp.text


async def test_calendar_valid_month_returns_200(db, client):
    owner = await make_user(db, "owner_cal_ok")
    family = await make_family(db, owner)

    resp = await client.get(
        f"/families/{family.id}/calendar?year=2026&month=7",
        headers=auth(token_for(owner)),
    )
    assert resp.status_code == 200, resp.text
    assert isinstance(resp.json(), list)


@pytest.mark.parametrize("ends_at", ["2026-07-01T10:00:00Z", "2026-07-01T11:00:00+02:00"])
async def test_calendar_rejects_non_positive_duration(db, client, ends_at):
    owner = await make_user(db, "owner_cal_duration")
    family = await make_family(db, owner)
    response = await client.post(
        f"/families/{family.id}/calendar",
        headers=auth(token_for(owner)),
        json={
            "title": "Встреча",
            "starts_at": "2026-07-01T13:00:00+03:00",
            "ends_at": ends_at,
        },
    )
    assert response.status_code == 422, response.text
    assert response.json()["detail"] == "Конец события должен быть позже начала"


async def test_calendar_patch_checks_stored_boundary_and_can_clear_end(db, client):
    owner = await make_user(db, "owner_cal_patch")
    family = await make_family(db, owner)
    headers = auth(token_for(owner))
    path = f"/families/{family.id}/calendar"
    # При разных смещениях 11:00 UTC позже 13:00 по Москве.
    created = await client.post(
        path,
        headers=headers,
        json={
            "title": "Встреча",
            "starts_at": "2026-07-01T13:00:00+03:00",
            "ends_at": "2026-07-01T11:00:00Z",
        },
    )
    assert created.status_code == 201, created.text
    event_path = f"{path}/{created.json()['id']}"

    for fields in (
        {"starts_at": "2026-07-01T11:01:00"},
        {"ends_at": "2026-07-01T12:00:00+02:00"},
    ):
        response = await client.patch(event_path, headers=headers, json=fields)
        assert response.status_code == 422, response.text

    moved = await client.patch(
        event_path,
        headers=headers,
        json={"starts_at": "2026-07-02T10:00:00", "ends_at": None},
    )
    assert moved.status_code == 200, moved.text
    assert moved.json()["ends_at"] is None
    assert datetime.fromisoformat(moved.json()["starts_at"]) == datetime(
        2026, 7, 2, 10, tzinfo=UTC
    )


async def test_calendar_patch_can_rename_legacy_event_without_changing_times(
    db, client
):
    owner = await make_user(db, "owner_cal_legacy")
    family = await make_family(db, owner)
    start = datetime(2026, 7, 1, 10, tzinfo=UTC)
    event = CalendarEvent(
        family_id=family.id,
        created_by=owner.id,
        title="Встреча",
        starts_at=start,
        ends_at=start,
    )
    db.add(event)
    await db.flush()
    renamed = await client.patch(
        f"/families/{family.id}/calendar/{event.id}",
        headers=auth(token_for(owner)),
        json={"title": "Завтрак"},
    )
    assert renamed.status_code == 200, renamed.text
    assert renamed.json()["title"] == "Завтрак"
    assert renamed.json()["ends_at"] == renamed.json()["starts_at"]

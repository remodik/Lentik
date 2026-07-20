"""Регресс на валидацию query-параметров календаря.

Требует живой Postgres (см. conftest). До фикса невалидные year/month
(month=13/0, year вне 1..9999) доходили до monthrange()/datetime() и падали в
неотловленный 500; теперь границы валидирует FastAPI (Query) → 422.
"""

from __future__ import annotations

import pytest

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

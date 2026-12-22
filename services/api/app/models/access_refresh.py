from uuid import UUID

from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base


class AccessRefresh(Base):
    """Одно ожидающее обновление на семью, в том числе уже удалённую."""

    __tablename__ = "access_refresh"

    family_id: Mapped[UUID] = mapped_column(primary_key=True)
    generation: Mapped[UUID]

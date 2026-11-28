from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.orm import DeclarativeBase
from app.core.config import settings

# 1. Async Engine (Connection Pool)
engine = create_async_engine(
    settings.DATABASE_URL,
    echo=False,
    pool_size=10,
    max_overflow=20,
)

# 2. Session Factory
AsyncSessionLocal = async_sessionmaker(
    bind=engine,
    class_=AsyncSession,
    expire_on_commit=False,
)


# 3. Base Class (for DB Tables)
class Base(DeclarativeBase):
    pass


# 4. FastAPI Dependency
async def get_db():
    async with AsyncSessionLocal() as session:
        yield session
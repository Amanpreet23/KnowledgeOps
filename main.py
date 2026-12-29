from contextlib import asynccontextmanager
from fastapi import FastAPI
from tortoise import Tortoise
from tortoise.contrib.fastapi import RegisterTortoise

from database.database_setup import TORTOISE_ORM
from routes import admin_routes
from routes.ingestion_routes import ingestion_routes
from routes.user_routes import user_router
from routes.chat_router import chat_router
from routes.admin_routes import admin_routes
from routes.knowledgebase_routes import document_router
import asyncio
from utils.ingestion_helper import recover_interrupted, worker

@asynccontextmanager
async def lifespan(app: FastAPI):
    async with RegisterTortoise(app, config=TORTOISE_ORM, generate_schemas=False):
        await recover_interrupted()
        worker_task = asyncio.create_task(worker())
        try:
            yield
        finally:
            worker_task.cancel()




app = FastAPI(lifespan=lifespan)
app.include_router(user_router)
app.include_router(ingestion_routes)
app.include_router(chat_router)
app.include_router(document_router)
app.include_router(admin_routes)
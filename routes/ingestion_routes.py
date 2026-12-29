from fastapi import BackgroundTasks, HTTPException
from pydantic import BaseModel, Field
from fastapi import APIRouter, Depends
from utils.helper import require_admin_access
from utils.ingestion_helper import run_ingestion, status, try_start


class IngestionRequest(BaseModel):
    dry_run: bool = True
    limit_files: int | None = Field(default=None, ge=1, le=1000)

ingestion_routes = APIRouter(prefix="/ingestion", tags=["Ingesting Documents"], dependencies=[Depends(require_admin_access)])


@ingestion_routes.post("/", status_code=202)
async def start_ingestion(body: IngestionRequest, background_tasks: BackgroundTasks):
    if not try_start(body.dry_run):
        raise HTTPException(status_code=409, detail="An ingestion run is already in progress")
    background_tasks.add_task(run_ingestion, body.dry_run, body.limit_files)
    return {"message": "Ingestion started", "dry_run": body.dry_run}


@ingestion_routes.get("/status")
async def ingestion_status():
    return dict(status)
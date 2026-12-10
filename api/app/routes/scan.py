from fastapi import APIRouter, File, Request, UploadFile

from ..errors import api_error
from ..schemas import ScanOut
from . import error_responses

router = APIRouter(tags=["scan"])

MAX_PHOTO_BYTES = 5 * 1024 * 1024
ALLOWED_CONTENT_TYPES = ("image/jpeg", "image/png", "image/webp")


@router.post(
    "/scan",
    response_model=ScanOut,
    operation_id="scan_photo",
    summary="Photo check: a belief over three freshness stages, or 'needs a human check'.",
    responses=error_responses(413, 415, 422, 501, 503),
)
async def scan_photo(
    request: Request,
    file: UploadFile = File(..., description="Photo of one batch: JPEG, PNG or WebP, up to 5 MB."),
) -> ScanOut:
    # The size and type checks are part of the contract from day one.
    if file.content_type not in ALLOWED_CONTENT_TYPES:
        api_error(415, "unsupported_image_type", "Send a JPEG, PNG or WebP photo.")
    data = await file.read(MAX_PHOTO_BYTES + 1)
    if len(data) > MAX_PHOTO_BYTES:
        api_error(413, "photo_too_large", "The photo is over 5 MB. Try a smaller one.")
    api_error(
        501, "not_implemented", "The photo check arrives with the model. Pick the stage by hand for now."
    )

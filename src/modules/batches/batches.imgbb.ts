import type { NextFunction, Request, Response } from "express";
import multer from "multer";
import { AppError } from "../../utils/app-error.ts";

/** Shared limits for batch image uploads (mirrored on the client). */
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
export const ALLOWED_IMAGE_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
] as const;

const IMGBB_UPLOAD_URL = "https://api.imgbb.com/1/upload";

/** Read lazily so a server restart (or late .env edit) is picked up. */
function imgbbApiKey(): string | undefined {
  return process.env.IMGBB_API_KEY || undefined;
}

/** Safe to log: boolean only, never the key itself. */
export function isImgbbConfigured(): boolean {
  return Boolean(imgbbApiKey());
}

/** In-memory multipart parsing; files never touch disk. */
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_IMAGE_BYTES },
  fileFilter: (_req, file, cb) => {
    if ((ALLOWED_IMAGE_TYPES as readonly string[]).includes(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error("Unsupported file type."));
    }
  },
});

/**
 * Parses a single `image` file field and normalises multer failures
 * (oversize, wrong type) into the standard 400 error envelope.
 */
export function uploadBatchImageFile(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  upload.single("image")(req, res, (error: unknown) => {
    if (!error) return next();
    if (error instanceof multer.MulterError && error.code === "LIMIT_FILE_SIZE") {
      return next(
        AppError.badRequest(
          `Image is too large. Maximum size is ${MAX_IMAGE_BYTES / (1024 * 1024)} MB.`,
        ),
      );
    }
    return next(
      AppError.badRequest("Only JPEG, PNG or WEBP images are accepted."),
    );
  });
}

export interface UploadableFile {
  buffer: Buffer;
  mimetype: string;
  originalname: string;
}

interface ImgbbAttempt {
  ok: boolean;
  status: number;
  url?: string;
  message?: string;
}

async function attemptImgbbUpload(body: FormData): Promise<ImgbbAttempt> {
  let response: globalThis.Response;
  try {
    response = await fetch(IMGBB_UPLOAD_URL, { method: "POST", body });
  } catch (error) {
    console.error("[imgbb] network failure:", error);
    return { ok: false, status: 0, message: "network error" };
  }

  const data = (await response.json().catch(() => null)) as {
    success?: boolean;
    data?: { url?: string; display_url?: string };
    error?: { message?: string };
  } | null;

  const url = data?.data?.url ?? data?.data?.display_url;
  if (response.ok && data?.success === true && url) {
    return { ok: true, status: response.status, url };
  }
  return {
    ok: false,
    status: response.status,
    message: data?.error?.message ?? "no error message",
  };
}

/**
 * Uploads one file to ImgBB with the server-only API key and returns
 * the direct image URL. ImgBB's binary endpoint rejects some formats
 * (e.g. PNG/WEBP) that its base64 endpoint accepts, so a rejected
 * binary upload is retried once as base64. Any continued failure
 * throws — callers must never report false success.
 */
export async function uploadImageToImgbb(file: UploadableFile): Promise<string> {
  const apiKey = imgbbApiKey();
  if (!apiKey) {
    console.error("[imgbb] IMGBB_API_KEY is not set on the server.");
    throw new AppError(502, "Image uploads are not configured.");
  }

  const binaryBody = new FormData();
  // ImgBB expects the key in the POST body (query-param keys 400 there).
  binaryBody.append("key", apiKey);
  binaryBody.append(
    "image",
    new Blob([new Uint8Array(file.buffer)], { type: file.mimetype }),
    file.originalname || "image",
  );

  const first = await attemptImgbbUpload(binaryBody);
  if (first.ok) return first.url as string;
  console.error(
    "[imgbb] binary upload rejected, retrying as base64:",
    first.status,
    first.message,
  );

  const base64Body = new FormData();
  base64Body.append("key", apiKey);
  base64Body.append("image", file.buffer.toString("base64"));

  const second = await attemptImgbbUpload(base64Body);
  if (second.ok) return second.url as string;
  console.error(
    "[imgbb] base64 upload rejected:",
    second.status,
    second.message,
  );
  throw new AppError(
    502,
    "ImgBB rejected this image. Try a JPEG photo instead.",
  );
}

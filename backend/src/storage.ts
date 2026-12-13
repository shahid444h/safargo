import fs from 'fs';
import path from 'path';
import { v4 as uuidv4 } from 'uuid';
import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { getDbPool, isDatabaseConfigured } from './db';
import { logger } from './logger';

export type DocOwnerRole = 'passenger' | 'operator' | 'agent' | 'admin';
export type DocType = 'kyc' | 'bus_photo' | 'ticket_pdf' | 'profile_avatar' | 'operator_doc';

export interface StoredDocumentMeta {
  id: string;
  ownerRole: DocOwnerRole;
  ownerId: string;
  docType: DocType;
  originalName: string;
  storageKey: string;
  storageProvider: 's3' | 'local';
  contentType: string;
  sizeBytes: number;
  isPrivate: boolean;
  createdAt: string;
}

const ALLOWED_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
]);

const EXT_BY_MIME: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'application/pdf': '.pdf',
};

const MAX_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MB
const LOCAL_UPLOAD_DIR = path.resolve(__dirname, '../data/uploads');
const localDocsRegistry = new Map<string, StoredDocumentMeta>();

let s3Client: S3Client | null = null;

export function isObjectStorageConfigured(): boolean {
  return Boolean(
    process.env.S3_BUCKET?.trim() &&
      process.env.S3_ACCESS_KEY_ID?.trim() &&
      process.env.S3_SECRET_ACCESS_KEY?.trim()
  );
}

function getS3Client(): S3Client {
  if (s3Client) return s3Client;
  s3Client = new S3Client({
    region: process.env.S3_REGION?.trim() || 'auto',
    endpoint: process.env.S3_ENDPOINT?.trim() || undefined,
    forcePathStyle: process.env.S3_FORCE_PATH_STYLE === 'true',
    credentials: {
      accessKeyId: process.env.S3_ACCESS_KEY_ID!.trim(),
      secretAccessKey: process.env.S3_SECRET_ACCESS_KEY!.trim(),
    },
  });
  return s3Client;
}

export async function uploadPrivateDocument(input: {
  ownerRole: DocOwnerRole;
  ownerId: string;
  docType: DocType;
  originalName: string;
  contentType: string;
  buffer: Buffer;
  isPrivate?: boolean;
}): Promise<StoredDocumentMeta> {
  const mime = input.contentType.toLowerCase().split(';')[0].trim();
  if (!ALLOWED_MIME_TYPES.has(mime)) {
    throw new Error(
      `Unsupported file type (${mime}). Allowed types: JPEG, PNG, WEBP, PDF.`
    );
  }
  if (!input.buffer || input.buffer.length === 0) {
    throw new Error('File payload is empty.');
  }
  if (input.buffer.length > MAX_UPLOAD_BYTES) {
    throw new Error(`File exceeds maximum size of ${MAX_UPLOAD_BYTES / (1024 * 1024)} MB.`);
  }

  const ext = EXT_BY_MIME[mime] || '.bin';
  const id = `doc-${uuidv4().slice(0, 12)}`;
  const safeName = (input.originalName || `upload${ext}`).replace(/[^a-zA-Z0-9._-]/g, '_');
  const storageKey = `${input.docType}/${input.ownerRole}/${input.ownerId}/${id}${ext}`;
  const isPrivate = input.isPrivate !== false;
  let storageProvider: 's3' | 'local' = 'local';

  if (isObjectStorageConfigured()) {
    const client = getS3Client();
    await client.send(
      new PutObjectCommand({
        Bucket: process.env.S3_BUCKET!.trim(),
        Key: storageKey,
        Body: input.buffer,
        ContentType: mime,
        Metadata: {
          ownerRole: input.ownerRole,
          ownerId: input.ownerId,
          docType: input.docType,
        },
      })
    );
    storageProvider = 's3';
  } else {
    fs.mkdirSync(LOCAL_UPLOAD_DIR, { recursive: true });
    const flatFile = path.join(LOCAL_UPLOAD_DIR, `${id}${ext}`);
    fs.writeFileSync(flatFile, input.buffer);
  }

  const meta: StoredDocumentMeta = {
    id,
    ownerRole: input.ownerRole,
    ownerId: input.ownerId,
    docType: input.docType,
    originalName: safeName,
    storageKey,
    storageProvider,
    contentType: mime,
    sizeBytes: input.buffer.length,
    isPrivate,
    createdAt: new Date().toISOString(),
  };

  if (isDatabaseConfigured()) {
    const p = getDbPool()!;
    await p.query(
      `INSERT INTO documents_metadata (
         id, owner_role, owner_id, doc_type, original_name,
         storage_key, storage_provider, content_type, size_bytes, is_private, created_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::timestamptz)`,
      [
        meta.id,
        meta.ownerRole,
        meta.ownerId,
        meta.docType,
        meta.originalName,
        meta.storageKey,
        meta.storageProvider,
        meta.contentType,
        meta.sizeBytes,
        meta.isPrivate,
        meta.createdAt,
      ]
    );
  } else {
    localDocsRegistry.set(meta.id, meta);
  }

  logger.info('document_uploaded', {
    docId: meta.id,
    ownerRole: meta.ownerRole,
    ownerId: meta.ownerId,
    docType: meta.docType,
    provider: meta.storageProvider,
    sizeBytes: meta.sizeBytes,
  });

  return meta;
}

export async function getDocumentMeta(docId: string): Promise<StoredDocumentMeta | null> {
  if (isDatabaseConfigured()) {
    const p = getDbPool()!;
    const res = await p.query(
      `SELECT id, owner_role, owner_id, doc_type, original_name, storage_key, storage_provider, content_type, size_bytes, is_private, created_at
       FROM documents_metadata WHERE id = $1`,
      [docId]
    );
    if (res.rows.length === 0) return null;
    const r = res.rows[0];
    return {
      id: r.id,
      ownerRole: r.owner_role,
      ownerId: r.owner_id,
      docType: r.doc_type,
      originalName: r.original_name,
      storageKey: r.storage_key,
      storageProvider: r.storage_provider,
      contentType: r.content_type,
      sizeBytes: r.size_bytes,
      isPrivate: r.is_private,
      createdAt: new Date(r.created_at).toISOString(),
    };
  }
  return localDocsRegistry.get(docId) ?? null;
}

export async function getAuthorizedDocumentDownload(
  meta: StoredDocumentMeta
): Promise<{ signedUrl?: string; localBuffer?: Buffer }> {
  if (meta.storageProvider === 's3' && isObjectStorageConfigured()) {
    const client = getS3Client();
    const cmd = new GetObjectCommand({
      Bucket: process.env.S3_BUCKET!.trim(),
      Key: meta.storageKey,
      ResponseContentDisposition: `inline; filename="${meta.originalName}"`,
    });
    const signedUrl = await getSignedUrl(client, cmd, { expiresIn: 300 });
    return { signedUrl };
  }

  const ext = path.extname(meta.storageKey) || '';
  const flatFile = path.join(LOCAL_UPLOAD_DIR, `${meta.id}${ext}`);
  if (!fs.existsSync(flatFile)) {
    throw new Error('Stored file not found on disk.');
  }
  return { localBuffer: fs.readFileSync(flatFile) };
}

import { AppError } from '../middleware/errorHandler.ts';
import { getFirebaseServerConfig } from '../security/verifyOwnerFirebaseToken.ts';

export type FsScalar = string | number | boolean | null | Date;

interface FsValue {
  nullValue?: null;
  booleanValue?: boolean;
  integerValue?: string;
  doubleValue?: number;
  timestampValue?: string;
  stringValue?: string;
  arrayValue?: { values?: FsValue[] };
  mapValue?: { fields?: Record<string, FsValue> };
}

interface FsDocument {
  name?: string;
  fields?: Record<string, FsValue>;
  createTime?: string;
  updateTime?: string;
}

export function getFirestoreRestBase(): {
  projectId: string;
  databaseId: string;
  documentRootName: string;
  documentsUrl: string;
  commitUrl: string;
} {
  const { projectId, firestoreDatabaseId } = getFirebaseServerConfig();
  const documentRootName = `projects/${projectId}/databases/${firestoreDatabaseId}/documents`;
  const documentsUrl = `https://firestore.googleapis.com/v1/${documentRootName}`;
  return {
    projectId,
    databaseId: firestoreDatabaseId,
    documentRootName,
    documentsUrl,
    commitUrl: `${documentsUrl}:commit`,
  };
}

export function toFsValue(val: unknown): FsValue {
  if (val === null || val === undefined) return { nullValue: null };
  if (typeof val === 'boolean') return { booleanValue: val };
  if (typeof val === 'number') {
    if (Number.isInteger(val) && Number.isSafeInteger(val)) {
      return { integerValue: String(val) };
    }
    return { doubleValue: val };
  }
  if (val instanceof Date) return { timestampValue: val.toISOString() };
  if (typeof val === 'string') return { stringValue: val };
  if (Array.isArray(val)) {
    return { arrayValue: { values: val.map((item) => toFsValue(item)) } };
  }
  if (typeof val === 'object') {
    const fields: Record<string, FsValue> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (v === undefined) continue;
      fields[k] = toFsValue(v);
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

export function toFsFields(obj: Record<string, unknown>): Record<string, FsValue> {
  const fields: Record<string, FsValue> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined) continue;
    fields[k] = toFsValue(v);
  }
  return fields;
}

export function fromFsValue(val: FsValue | undefined): unknown {
  if (!val) return undefined;
  if ('nullValue' in val) return null;
  if ('booleanValue' in val) return Boolean(val.booleanValue);
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return Number(val.doubleValue);
  if ('timestampValue' in val) return val.timestampValue;
  if ('stringValue' in val) return val.stringValue;
  if ('arrayValue' in val) return (val.arrayValue?.values ?? []).map((item) => fromFsValue(item));
  if ('mapValue' in val) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val.mapValue?.fields ?? {})) {
      out[k] = fromFsValue(v);
    }
    return out;
  }
  return undefined;
}

export function fromFsDocument<T = Record<string, unknown>>(doc: FsDocument): {
  id: string;
  updateTime: string;
  createTime: string;
  data: T;
} {
  const name = doc.name ?? '';
  const id = name.split('/').pop() ?? '';
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(doc.fields ?? {})) {
    out[k] = fromFsValue(v);
  }
  return {
    id,
    updateTime: doc.updateTime ?? '',
    createTime: doc.createTime ?? '',
    data: out as T,
  };
}

function mapRestError(status: number, bodyText: string, fallback: string): AppError {
  try {
    const parsed = JSON.parse(bodyText) as { error?: { message?: string; status?: string } };
    const msg = parsed?.error?.message || fallback;
    const grpcStatus = parsed?.error?.status || '';
    if (status === 401 || status === 403 || grpcStatus === 'PERMISSION_DENIED') {
      return new AppError(403, 'FORBIDDEN', msg);
    }
    if (status === 409 || grpcStatus === 'FAILED_PRECONDITION' || grpcStatus === 'ABORTED' || grpcStatus === 'ALREADY_EXISTS') {
      return new AppError(409, 'CONFLICT', msg);
    }
    if (status === 404 || grpcStatus === 'NOT_FOUND') {
      return new AppError(404, 'NOT_FOUND', msg);
    }
    return new AppError(status >= 400 && status < 500 ? status : 502, 'DATABASE_ERROR', msg);
  } catch {
    return new AppError(status >= 400 && status < 500 ? status : 502, 'DATABASE_ERROR', fallback);
  }
}

export async function fsGetDocument<T = Record<string, unknown>>(
  docPath: string,
  ownerIdToken: string,
): Promise<{ exists: boolean; updateTime: string; data: T | null }> {
  const { documentsUrl } = getFirestoreRestBase();
  const cleanPath = docPath.replace(/^\/+/, '');
  const response = await fetch(`${documentsUrl}/${cleanPath}`, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${ownerIdToken}`,
      Accept: 'application/json',
    },
    signal: AbortSignal.timeout(12_000),
  });

  if (response.status === 404) {
    return { exists: false, updateTime: '', data: null };
  }
  const text = await response.text();
  if (!response.ok) {
    throw mapRestError(response.status, text, `Firestore REST GET failed for ${cleanPath}.`);
  }
  const parsed = JSON.parse(text) as FsDocument;
  const decoded = fromFsDocument<T>(parsed);
  return {
    exists: true,
    updateTime: decoded.updateTime,
    data: decoded.data,
  };
}

export async function fsListDocuments<T = Record<string, unknown>>(
  collectionPath: string,
  ownerIdToken: string,
  pageSize = 200,
): Promise<Array<{ id: string; updateTime: string; data: T }>> {
  const { documentsUrl } = getFirestoreRestBase();
  const cleanCol = collectionPath.replace(/^\/+/, '');
  const url = new URL(`${documentsUrl}/${cleanCol}`);
  url.searchParams.set('pageSize', String(Math.min(300, Math.max(1, pageSize))));

  const response = await fetch(url, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${ownerIdToken}`,
      Accept: 'application/json',
    },
    signal: AbortSignal.timeout(12_000),
  });

  const text = await response.text();
  if (!response.ok) {
    throw mapRestError(response.status, text, `Firestore REST LIST failed for ${cleanCol}.`);
  }
  const parsed = JSON.parse(text) as { documents?: FsDocument[] };
  return (parsed.documents ?? []).map((d) => {
    const decoded = fromFsDocument<T>(d);
    return { id: decoded.id, updateTime: decoded.updateTime, data: decoded.data };
  });
}

export interface FsCommitWriteOp {
  docPath: string;
  fields?: Record<string, unknown>;
  serverTimestampFields?: string[];
  currentDocument?: { exists?: boolean; updateTime?: string };
  delete?: boolean;
}

export async function fsCommitWrites(
  ops: FsCommitWriteOp[],
  ownerIdToken: string,
): Promise<{ commitTime: string }> {
  const { documentRootName, commitUrl } = getFirestoreRestBase();
  const writes = ops.map((op) => {
    const fullName = `${documentRootName}/${op.docPath.replace(/^\/+/, '')}`;
    if (op.delete) {
      return {
        delete: fullName,
        ...(op.currentDocument ? { currentDocument: op.currentDocument } : {}),
      };
    }
    const cleanObj: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(op.fields ?? {})) {
      if (v !== undefined) cleanObj[k] = v;
    }
    const transforms = (op.serverTimestampFields ?? []).map((fieldPath) => ({
      fieldPath,
      setToServerValue: 'REQUEST_TIME',
    }));
    return {
      update: {
        name: fullName,
        fields: toFsFields(cleanObj),
      },
      ...(transforms.length > 0 ? { updateTransforms: transforms } : {}),
      ...(op.currentDocument ? { currentDocument: op.currentDocument } : {}),
    };
  });

  const response = await fetch(commitUrl, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${ownerIdToken}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({ writes }),
    signal: AbortSignal.timeout(15_000),
  });

  const text = await response.text();
  if (!response.ok) {
    throw mapRestError(response.status, text, 'Firestore REST commit failed.');
  }
  const parsed = JSON.parse(text) as { commitTime?: string };
  return { commitTime: parsed.commitTime ?? new Date().toISOString() };
}

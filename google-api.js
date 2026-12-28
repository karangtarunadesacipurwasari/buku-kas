import { googleApiConfig } from "./google-api-config.js";

const SHEETS_BASE = "https://sheets.googleapis.com/v4/spreadsheets";
const DRIVE_BASE = "https://www.googleapis.com/drive/v3";
const DRIVE_UPLOAD_BASE = "https://www.googleapis.com/upload/drive/v3";
const EXPECTED_HEADERS = ["NO", "TANGGAL", "KETERANGAN", "KATEGORI", "JENIS", "MASUK", "KELUAR", "DICATAT OLEH"];
const APP_ID_HEADER = "ID_APLIKASI";
const PHOTO_ID_HEADER = "ID_FILE_BUKTI";

let accessToken;
let selectedFolderId;
let pickerApiPromise;
let schemaReady = false;

export function setAccessToken(token) {
  accessToken = token;
  selectedFolderId = undefined;
  schemaReady = false;
}

export function clearAccessToken() {
  accessToken = undefined;
  selectedFolderId = undefined;
  schemaReady = false;
}

function authHeaders(extraHeaders = {}) {
  if (!accessToken) throw new Error("Sesi Google berakhir. Keluar lalu masuk kembali.");
  return { Authorization: `Bearer ${accessToken}`, ...extraHeaders };
}

async function requestJson(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: authHeaders(options.headers)
  });
  if (!response.ok) {
    if (response.status === 401) throw new Error("Sesi Google berakhir. Keluar lalu masuk kembali.");
    let detail = response.statusText;
    try {
      const body = await response.json();
      detail = body.error?.message || detail;
    } catch (error) {
      detail = `${detail || "Permintaan gagal"} (${error.message})`;
    }
    throw new Error(`Google API (${response.status}): ${detail}`);
  }
  if (response.status === 204) return null;
  return response.json();
}

async function requestBlob(url) {
  const response = await fetch(url, { headers: authHeaders() });
  if (!response.ok) {
    if (response.status === 401) throw new Error("Sesi Google berakhir. Keluar lalu masuk kembali.");
    let detail = response.statusText;
    try {
      const body = await response.json();
      detail = body.error?.message || detail;
    } catch (error) {
      detail = `${detail || "Permintaan gagal"} (${error.message})`;
    }
    throw new Error(`Google Drive (${response.status}): ${detail}`);
  }
  return response.blob();
}

function valuesUrl(range) {
  return `${SHEETS_BASE}/${googleApiConfig.spreadsheetId}/values/${encodeURIComponent(range)}`;
}

async function getValues(range, options = "") {
  const suffix = options ? `?${options}` : "";
  const result = await requestJson(`${valuesUrl(range)}${suffix}`);
  return result.values || [];
}

async function updateValues(range, values) {
  return requestJson(`${valuesUrl(range)}?valueInputOption=RAW`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ values })
  });
}

async function ensureSheetMetadata() {
  if (schemaReady) return;
  const headerRows = await getValues(`${googleApiConfig.sheetName}!A2:J2`);
  const headers = headerRows[0] || [];
  const actualHeaders = headers.slice(0, EXPECTED_HEADERS.length).map((value) => String(value).trim().toUpperCase());
  if (EXPECTED_HEADERS.some((header, index) => actualHeaders[index] !== header)) {
    throw new Error("Header tab TRANSAKSI tidak sesuai format file buku kas. Tidak ada perubahan pada spreadsheet.");
  }

  const appIdHeader = String(headers[8] || "").trim();
  const photoIdHeader = String(headers[9] || "").trim();
  if ((appIdHeader && appIdHeader !== APP_ID_HEADER) || (photoIdHeader && photoIdHeader !== PHOTO_ID_HEADER)) {
    throw new Error("Kolom metadata I:J sudah dipakai. Spreadsheet tidak diubah.");
  }

  if (!appIdHeader || !photoIdHeader) {
    const extraRows = await getValues(`${googleApiConfig.sheetName}!I3:J`);
    if (extraRows.some((row) => row.some((value) => value !== "" && value !== null && value !== undefined))) {
      throw new Error("Kolom I:J sudah berisi data. Spreadsheet tidak diubah.");
    }
    await updateValues(`${googleApiConfig.sheetName}!I2:J2`, [[APP_ID_HEADER, PHOTO_ID_HEADER]]);
  }
  schemaReady = true;
}

function dateToIso(value) {
  if (typeof value === "number" && Number.isFinite(value)) {
    const date = new Date(Date.UTC(1899, 11, 30) + Math.floor(value) * 86400000);
    return date.toISOString().slice(0, 10);
  }
  const text = String(value || "").trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
  const match = text.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/);
  if (match) return `${match[3]}-${match[2].padStart(2, "0")}-${match[1].padStart(2, "0")}`;
  return "";
}

function toTransaction(row, index) {
  if (!row.some((value) => value !== "" && value !== null && value !== undefined)) return null;
  const income = Number(row[5]) || 0;
  const expense = Number(row[6]) || 0;
  const typeValue = String(row[4] || "").toLowerCase();
  const type = income !== 0 ? "masuk" : expense !== 0 ? "keluar" :
    typeValue.includes("masuk") || typeValue.includes("pemasukan") ? "masuk" : "keluar";
  const amount = Math.abs(income || expense);
  const date = dateToIso(row[1]);
  const description = String(row[2] || "").trim();
  if (!amount || !date || !description) return null;

  return {
    id: String(row[8] || `legacy-row-${index + 3}`),
    rowIndex: index + 3,
    number: Number(row[0]) || index + 1,
    type,
    amount,
    description,
    category: String(row[3] || ""),
    date,
    recordedBy: String(row[7] || ""),
    photoId: String(row[9] || "")
  };
}

export async function listTransactions() {
  await ensureSheetMetadata();
  const values = await getValues(
    `${googleApiConfig.sheetName}!A3:J`,
    "valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=SERIAL_NUMBER"
  );
  return values.map(toTransaction).filter(Boolean);
}

async function loadPickerApi() {
  if (window.google?.picker) return;
  if (!pickerApiPromise) {
    pickerApiPromise = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "https://apis.google.com/js/api.js";
      script.async = true;
      script.onload = () => {
        if (!window.gapi?.load) {
          reject(new Error("Google Picker tidak dapat dimuat."));
          return;
        }
        window.gapi.load("picker", {
          callback: () => window.google?.picker
            ? resolve()
            : reject(new Error("Google Picker tidak dapat dimuat.")),
          onerror: () => reject(new Error("Google Picker tidak dapat dimuat."))
        });
      };
      script.onerror = () => reject(new Error("Google Picker API gagal dimuat."));
      document.head.append(script);
    });
  }
  try {
    await pickerApiPromise;
  } catch (error) {
    pickerApiPromise = undefined;
    throw error;
  }
}

async function pickDriveFolder() {
  await loadPickerApi();
  return new Promise((resolve, reject) => {
    try {
      const picker = window.google.picker;
      const folderView = new picker.DocsView(picker.ViewId.FOLDERS)
        .setIncludeFolders(true)
        .setSelectFolderEnabled(true);
      const dialog = new picker.PickerBuilder()
        .addView(folderView)
        .setOAuthToken(accessToken)
        .setDeveloperKey(googleApiConfig.apiKey)
        .setAppId(googleApiConfig.projectNumber)
        .setOrigin(window.location.origin)
        .setCallback((data) => {
          if (data.action === picker.Action.PICKED) resolve(data.docs?.[0]?.id || null);
          if (data.action === picker.Action.CANCEL) resolve(null);
        })
        .build();
      dialog.setVisible(true);
    } catch (error) {
      reject(error);
    }
  });
}

export async function authorizeDriveFolder() {
  const chosenFolderId = await pickDriveFolder();
  if (!chosenFolderId) throw new Error("Folder Drive belum dipilih.");
  if (chosenFolderId !== googleApiConfig.driveFolderId) {
    throw new Error("Pilih folder Drive yang sudah ditautkan ke aplikasi.");
  }
  const folder = await requestJson(`${DRIVE_BASE}/files/${encodeURIComponent(chosenFolderId)}?fields=id,mimeType`);
  if (folder.mimeType !== "application/vnd.google-apps.folder") {
    throw new Error("Item yang dipilih bukan folder Google Drive.");
  }
  selectedFolderId = folder.id;
}

export async function uploadPhoto(file, transactionId) {
  if (!selectedFolderId) throw new Error("Folder bukti Drive belum diizinkan.");
  const boundary = `bukuKas_${crypto.randomUUID()}`;
  const safeName = file.name.replace(/[\\/:*?"<>|]/g, "_");
  const metadata = {
    name: `bukti-${transactionId}-${safeName}`,
    parents: [selectedFolderId]
  };
  const body = new Blob([
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n`,
    `--${boundary}\r\nContent-Type: ${file.type || "application/octet-stream"}\r\n\r\n`,
    file,
    `\r\n--${boundary}--`
  ], { type: `multipart/related; boundary=${boundary}` });
  const result = await requestJson(`${DRIVE_UPLOAD_BASE}/files?uploadType=multipart&fields=id`, {
    method: "POST",
    headers: { "Content-Type": `multipart/related; boundary=${boundary}` },
    body
  });
  return result.id;
}

export async function getPhoto(fileId) {
  return requestBlob(`${DRIVE_BASE}/files/${encodeURIComponent(fileId)}?alt=media`);
}

export async function deletePhoto(fileId) {
  if (!fileId) return;
  await requestJson(`${DRIVE_BASE}/files/${encodeURIComponent(fileId)}`, { method: "DELETE" });
}

export async function appendTransaction(transaction) {
  const existing = await listTransactions();
  const nextNumber = existing.reduce((max, item) => Math.max(max, item.number), 0) + 1;
  const row = [
    nextNumber,
    transaction.date,
    transaction.description,
    transaction.category,
    transaction.type === "masuk" ? "Pemasukan" : "Pengeluaran",
    transaction.type === "masuk" ? transaction.amount : "",
    transaction.type === "keluar" ? transaction.amount : "",
    transaction.recordedBy,
    transaction.id,
    transaction.photoId || ""
  ];
  const range = encodeURIComponent(`${googleApiConfig.sheetName}!A:J`);
  const result = await requestJson(
    `${SHEETS_BASE}/${googleApiConfig.spreadsheetId}/values/${range}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ values: [row] })
    }
  );
  const match = result.updates?.updatedRange?.match(/!A(\d+):J\d+$/);
  return { number: nextNumber, rowIndex: match ? Number(match[1]) : null };
}

export async function deleteTransaction(rowIndex) {
  if (!Number.isInteger(rowIndex) || rowIndex < 3) throw new Error("Baris transaksi tidak valid.");
  await requestJson(`${SHEETS_BASE}/${googleApiConfig.spreadsheetId}:batchUpdate`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      requests: [{
        deleteDimension: {
          range: {
            sheetId: googleApiConfig.sheetId,
            dimension: "ROWS",
            startIndex: rowIndex - 1,
            endIndex: rowIndex
          }
        }
      }]
    })
  });
}

import * as GoogleApi from "./google-api.js";

const STORAGE_KEY = "karang-taruna-buku-kas-v1";
const isDemoMode = window.bukuKasDemo === true;

const form = document.getElementById("transaction-form");
const amountInput = document.getElementById("amount");
const descriptionInput = document.getElementById("description");
const categoryInput = document.getElementById("category");
const dateInput = document.getElementById("date");
const recordedByInput = document.getElementById("recorded-by");
const photoInput = document.getElementById("evidence-photo");
const photoName = document.getElementById("evidence-photo-name");
const photoPreview = document.getElementById("evidence-photo-preview");
const message = document.getElementById("form-message");
const list = document.getElementById("transaction-list");
const emptyState = document.getElementById("empty-state");
const searchInput = document.getElementById("search");
const monthFilter = document.getElementById("month-filter");
const typeFilter = document.getElementById("type-filter");
const photoDialog = document.getElementById("photo-dialog");
const photoViewer = document.getElementById("photo-viewer");
const photoCaption = document.getElementById("photo-caption");

let transactions = isDemoMode ? loadTransactions() : [];
let cloudReady = isDemoMode;
let photoDatabase;
let photoPreviewUrl = null;
let photoViewerUrl = null;

function localDateString(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function formatCurrency(value) {
  return new Intl.NumberFormat("id-ID", {
    style: "currency",
    currency: "IDR",
    maximumFractionDigits: 0
  }).format(value);
}

function formatDate(value) {
  const [year, month, day] = value.split("-").map(Number);
  return new Intl.DateTimeFormat("id-ID", {
    day: "numeric",
    month: "short",
    year: "numeric"
  }).format(new Date(year, month - 1, day));
}

function isValidTransaction(item) {
  return item && typeof item.id === "string" &&
    (item.type === "masuk" || item.type === "keluar") &&
    typeof item.amount === "number" && Number.isFinite(item.amount) && item.amount > 0 &&
    typeof item.description === "string" &&
    typeof item.category === "string" &&
    typeof item.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(item.date) &&
    typeof item.recordedBy === "string";
}

function loadTransactions() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (!saved) return [];
    const parsed = JSON.parse(saved);
    if (!Array.isArray(parsed)) throw new Error("Format data buku kas tidak sesuai.");
    return parsed.filter(isValidTransaction);
  } catch (error) {
    message.textContent = `Data tidak dapat dibaca: ${error.message}`;
    message.classList.add("error");
    return [];
  }
}

function saveTransactions() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(transactions));
    message.textContent = "Perubahan tersimpan di perangkat ini.";
    message.classList.remove("error");
    return true;
  } catch (error) {
    message.textContent = `Gagal menyimpan data: ${error.message}`;
    message.classList.add("error");
    return false;
  }
}

function openPhotoDatabase() {
  if (!("indexedDB" in window)) {
    return Promise.reject(new Error("Penyimpanan foto tidak didukung di browser ini."));
  }
  if (!photoDatabase) {
    photoDatabase = new Promise((resolve, reject) => {
      const request = indexedDB.open("karang-taruna-buku-kas-photos", 1);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains("photos")) {
          request.result.createObjectStore("photos", { keyPath: "id" });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error("Database foto tidak dapat dibuka."));
    });
  }
  return photoDatabase;
}

async function storePhoto(id, file) {
  const database = await openPhotoDatabase();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction("photos", "readwrite");
    transaction.objectStore("photos").put({ id, blob: file });
    transaction.oncomplete = resolve;
    transaction.onerror = () => reject(transaction.error || new Error("Foto tidak dapat disimpan."));
    transaction.onabort = () => reject(transaction.error || new Error("Penyimpanan foto dibatalkan."));
  });
}

async function loadPhoto(id) {
  const database = await openPhotoDatabase();
  return new Promise((resolve, reject) => {
    const request = database.transaction("photos", "readonly").objectStore("photos").get(id);
    request.onsuccess = () => resolve(request.result ? request.result.blob : null);
    request.onerror = () => reject(request.error || new Error("Foto tidak dapat dibaca."));
  });
}

async function removePhoto(id) {
  const database = await openPhotoDatabase();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction("photos", "readwrite");
    transaction.objectStore("photos").delete(id);
    transaction.oncomplete = resolve;
    transaction.onerror = () => reject(transaction.error || new Error("Foto tidak dapat dihapus."));
    transaction.onabort = () => reject(transaction.error || new Error("Penghapusan foto dibatalkan."));
  });
}

function transactionSum(items, type) {
  return items.reduce((sum, item) => item.type === type ? sum + item.amount : sum, 0);
}

function updateSummary() {
  const currentMonth = localDateString(new Date()).slice(0, 7);
  const monthTransactions = transactions.filter((item) => item.date.startsWith(currentMonth));
  const balance = transactionSum(transactions, "masuk") - transactionSum(transactions, "keluar");
  const income = transactionSum(monthTransactions, "masuk");
  const expense = transactionSum(monthTransactions, "keluar");

  document.getElementById("balance-total").textContent = formatCurrency(balance);
  document.getElementById("income-total").textContent = formatCurrency(income);
  document.getElementById("expense-total").textContent = formatCurrency(expense);
  document.getElementById("income-count").textContent = `${monthTransactions.filter((item) => item.type === "masuk").length} transaksi masuk`;
  document.getElementById("expense-count").textContent = `${monthTransactions.filter((item) => item.type === "keluar").length} transaksi keluar`;
}

function createCell(className) {
  const cell = document.createElement("td");
  if (className) cell.className = className;
  return cell;
}

function renderTransactions() {
  const query = searchInput.value.trim().toLocaleLowerCase("id-ID");
  const month = monthFilter.value;
  const type = typeFilter.value;
  const matching = transactions
    .filter((item) => (!month || item.date.startsWith(month)) &&
      (type === "semua" || item.type === type) &&
      (!query || `${item.description} ${item.category} ${item.recordedBy}`.toLocaleLowerCase("id-ID").includes(query)))
    .sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id));

  list.replaceChildren();
  document.getElementById("transaction-count").textContent = `${matching.length} transaksi`;
  emptyState.classList.toggle("visible", matching.length === 0);

  matching.forEach((item) => {
    const row = document.createElement("tr");
    const descriptionCell = createCell("description-cell");
    const description = document.createElement("strong");
    description.textContent = item.description;
    const detail = document.createElement("small");
    detail.textContent = `${item.category}${item.recordedBy ? ` · ${item.recordedBy}` : ""}`;
    descriptionCell.append(description, detail);

    const dateCell = createCell("date-cell");
    dateCell.textContent = formatDate(item.date);

    const amountCell = createCell(`amount-cell ${item.type === "masuk" ? "income" : "expense"}`);
    amountCell.textContent = `${item.type === "masuk" ? "+" : "−"} ${formatCurrency(item.amount)}`;

    const evidenceCell = createCell();
    if (item.photoId) {
      const photoButton = document.createElement("button");
      photoButton.className = "photo-view-button";
      photoButton.type = "button";
      photoButton.textContent = "Lihat foto";
      photoButton.setAttribute("aria-label", `Lihat bukti foto transaksi ${item.description}`);
      photoButton.addEventListener("click", () => viewPhoto(item));
      evidenceCell.append(photoButton);
    } else {
      evidenceCell.textContent = "—";
      evidenceCell.className = "no-photo";
    }

    const actionCell = createCell("transaction-actions");
    const deleteButton = document.createElement("button");
    deleteButton.className = "delete-button";
    deleteButton.type = "button";
    deleteButton.textContent = "×";
    deleteButton.setAttribute("aria-label", `Hapus transaksi ${item.description}`);
    deleteButton.addEventListener("click", () => deleteTransaction(item.id));
    actionCell.append(deleteButton);

    row.append(descriptionCell, dateCell, amountCell, evidenceCell, actionCell);
    list.append(row);
  });
}

async function viewPhoto(transaction) {
  try {
    const photo = isDemoMode
      ? await loadPhoto(transaction.photoId)
      : await GoogleApi.getPhoto(transaction.photoId);
    if (!photo) throw new Error("Bukti foto ini tidak ditemukan.");
    if (photoViewerUrl) URL.revokeObjectURL(photoViewerUrl);
    photoViewerUrl = URL.createObjectURL(photo);
    photoViewer.src = photoViewerUrl;
    photoViewer.alt = `Bukti foto transaksi ${transaction.description}`;
    photoCaption.textContent = `Bukti foto: ${transaction.description}`;
    photoDialog.showModal();
  } catch (error) {
    message.textContent = `Gagal membuka bukti foto: ${error.message}`;
    message.classList.add("error");
  }
}

function clearPhotoPreview() {
  if (photoPreviewUrl) URL.revokeObjectURL(photoPreviewUrl);
  photoPreviewUrl = null;
  photoPreview.removeAttribute("src");
  photoPreview.hidden = true;
  photoName.textContent = isDemoMode
    ? "Pilih foto dari galeri atau file manager. Foto tersimpan di perangkat ini."
    : "Foto bukti akan diunggah ke Google Drive saat transaksi disimpan.";
}

function render() {
  updateSummary();
  renderTransactions();
}

async function reloadCloudTransactions() {
  const submitButton = form.querySelector('button[type="submit"]');
  cloudReady = false;
  submitButton.disabled = true;
  message.textContent = "Memuat transaksi dari Google Sheets...";
  message.classList.remove("error");
  try {
    transactions = await GoogleApi.listTransactions();
    cloudReady = true;
    render();
    message.textContent = "Data tersinkron dari Google Sheets.";
  } catch (error) {
    message.textContent = `Gagal memuat Google Sheets: ${error.message}`;
    message.classList.add("error");
  } finally {
    submitButton.disabled = !cloudReady;
  }
}

async function deleteTransaction(id) {
  const transaction = transactions.find((item) => item.id === id);
  if (!transaction || !window.confirm(`Hapus transaksi "${transaction.description}"?`)) return;
  if (!isDemoMode) {
    try {
      await GoogleApi.deleteTransaction(transaction.rowIndex);
    } catch (error) {
      message.textContent = `Transaksi gagal dihapus dari Google Sheets: ${error.message}`;
      message.classList.add("error");
      return;
    }

    transactions = transactions.filter((item) => item.id !== id);
    render();
    if (transaction.photoId) {
      try {
        await GoogleApi.deletePhoto(transaction.photoId);
      } catch (error) {
        message.textContent = `Transaksi dihapus, tetapi foto di Drive gagal dihapus: ${error.message}`;
        message.classList.add("error");
        return;
      }
    }
    message.textContent = "Transaksi dihapus dari Google Sheets.";
    message.classList.remove("error");
    try {
      transactions = await GoogleApi.listTransactions();
      render();
    } catch (error) {
      message.textContent = `Transaksi terhapus, tetapi daftar gagal diperbarui: ${error.message}`;
      message.classList.add("error");
    }
    return;
  }

  const previous = transactions;
  transactions = transactions.filter((item) => item.id !== id);
  if (!saveTransactions()) {
    transactions = previous;
    return;
  }
  if (transaction.photoId) {
    try {
      await removePhoto(transaction.photoId);
    } catch (error) {
      message.textContent = `Transaksi dihapus, tetapi foto bukti gagal dihapus: ${error.message}`;
      message.classList.add("error");
    }
  }
  render();
}

function csvValue(value) {
  return `"${String(value).replaceAll('"', '""')}"`;
}

function exportCsv() {
  if (transactions.length === 0) {
    message.textContent = "Belum ada transaksi untuk diekspor.";
    message.classList.remove("error");
    return;
  }
  const rows = [
    ["Tanggal", "Jenis", "Keterangan", "Kategori", "Nominal", "Dicatat oleh"],
    ...transactions
      .slice()
      .sort((a, b) => a.date.localeCompare(b.date))
      .map((item) => [item.date, item.type === "masuk" ? "Pemasukan" : "Pengeluaran", item.description, item.category, item.amount, item.recordedBy])
  ];
  const csv = `\uFEFF${rows.map((row) => row.map(csvValue).join(",")).join("\r\n")}`;
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `buku-kas-${localDateString(new Date())}.csv`;
  link.click();
  URL.revokeObjectURL(url);
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!cloudReady) {
    message.textContent = "Data belum tersambung. Perbaiki koneksi sebelum menyimpan.";
    message.classList.add("error");
    return;
  }
  const amount = Number(amountInput.value);
  if (!Number.isSafeInteger(amount) || amount <= 0) {
    message.textContent = "Nominal harus berupa angka bulat lebih dari 0.";
    message.classList.add("error");
    amountInput.focus();
    return;
  }

  const photoFile = photoInput.files[0];
  if (photoFile && !photoFile.type.startsWith("image/")) {
    message.textContent = "File bukti harus berupa gambar.";
    message.classList.add("error");
    photoInput.focus();
    return;
  }

  const transactionId = globalThis.crypto?.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const newTransaction = {
    id: transactionId,
    type: new FormData(form).get("type"),
    amount,
    description: descriptionInput.value.trim(),
    category: categoryInput.value,
    date: dateInput.value,
    recordedBy: recordedByInput.value.trim(),
    ...(isDemoMode && photoFile ? { photoId: transactionId } : {})
  };
  if (!newTransaction.description || !newTransaction.date || !isValidTransaction(newTransaction)) {
    message.textContent = "Lengkapi keterangan, nominal, dan tanggal transaksi dengan benar.";
    message.classList.add("error");
    return;
  }

  const submitButton = form.querySelector('button[type="submit"]');
  submitButton.disabled = true;

  if (isDemoMode) {
    if (photoFile) {
      try {
        await storePhoto(newTransaction.id, photoFile);
      } catch (error) {
        message.textContent = `Gagal menyimpan foto bukti: ${error.message}`;
        message.classList.add("error");
        submitButton.disabled = false;
        return;
      }
    }
    const previous = transactions;
    transactions = [...transactions, newTransaction];
    if (!saveTransactions()) {
      transactions = previous;
      if (photoFile) {
        try {
          await removePhoto(newTransaction.id);
        } catch (error) {
          message.textContent = `Data transaksi gagal disimpan dan foto sementara gagal dibersihkan: ${error.message}`;
          message.classList.add("error");
        }
      }
      submitButton.disabled = false;
      return;
    }
  } else {
    let uploadedPhotoId;
    try {
      if (photoFile) uploadedPhotoId = await GoogleApi.uploadPhoto(photoFile, newTransaction.id);
      await GoogleApi.appendTransaction({ ...newTransaction, photoId: uploadedPhotoId || "" });
    } catch (error) {
      message.textContent = `Gagal menyimpan ke Google Sheets: ${error.message}${
        uploadedPhotoId ? " Foto mungkin sudah terunggah ke Drive; periksa folder sebelum mencoba lagi." : ""
      }`;
      message.classList.add("error");
      submitButton.disabled = false;
      return;
    }

    form.reset();
    clearPhotoPreview();
    dateInput.value = localDateString(new Date());
    message.textContent = "Transaksi tersimpan di Google Sheets.";
    message.classList.remove("error");
    try {
      transactions = await GoogleApi.listTransactions();
    } catch (error) {
      message.textContent = `Transaksi tersimpan, tetapi daftar gagal diperbarui: ${error.message}`;
      message.classList.add("error");
    }
    render();
    descriptionInput.focus();
    submitButton.disabled = false;
    return;
  }

  form.reset();
  clearPhotoPreview();
  dateInput.value = localDateString(new Date());
  render();
  descriptionInput.focus();
  submitButton.disabled = false;
});

photoInput.addEventListener("change", () => {
  clearPhotoPreview();
  const file = photoInput.files[0];
  if (!file) return;
  if (!file.type.startsWith("image/")) {
    photoInput.value = "";
    photoName.textContent = "File harus berupa gambar.";
    message.textContent = "File bukti harus berupa gambar.";
    message.classList.add("error");
    return;
  }
  photoName.textContent = file.name;
  photoPreviewUrl = URL.createObjectURL(file);
  photoPreview.src = photoPreviewUrl;
  photoPreview.hidden = false;
});

document.getElementById("close-photo-button").addEventListener("click", () => photoDialog.close());
photoDialog.addEventListener("close", () => {
  if (photoViewerUrl) URL.revokeObjectURL(photoViewerUrl);
  photoViewerUrl = null;
  photoViewer.removeAttribute("src");
});

searchInput.addEventListener("input", renderTransactions);
monthFilter.addEventListener("change", renderTransactions);
typeFilter.addEventListener("change", renderTransactions);
document.getElementById("clear-filter").addEventListener("click", () => {
  searchInput.value = "";
  monthFilter.value = "";
  typeFilter.value = "semua";
  renderTransactions();
});
document.getElementById("export-button").addEventListener("click", exportCsv);

function updateConnectionStatus() {
  const badge = document.getElementById("connection-badge");
  if (navigator.onLine) {
    badge.classList.remove("offline");
  } else {
    badge.classList.add("offline");
  }
}

window.addEventListener("online", updateConnectionStatus);
window.addEventListener("offline", updateConnectionStatus);
updateConnectionStatus();

dateInput.value = localDateString(new Date());
document.getElementById("today-label").textContent = new Intl.DateTimeFormat("id-ID", {
  weekday: "long",
  day: "numeric",
  month: "long",
  year: "numeric"
}).format(new Date());
photoName.textContent = isDemoMode
  ? "Pilih foto dari galeri atau file manager. Foto tersimpan di perangkat ini."
  : "Foto bukti akan diunggah ke Google Drive saat transaksi disimpan.";
document.querySelector(".privacy-note").textContent = isDemoMode
  ? "Mode demo menyimpan transaksi dan foto hanya di browser pada perangkat ini."
  : "Transaksi disimpan di Google Sheets dan foto bukti di Google Drive. Perlu koneksi internet untuk sinkronisasi.";
render();
if (!isDemoMode) void reloadCloudTransactions();


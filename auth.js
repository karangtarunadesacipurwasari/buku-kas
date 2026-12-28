import { firebaseConfig } from "./firebase-config.js";

const allowedEmail = "karangtaruna.desa.cipurwasari@gmail.com";
const authGate = document.getElementById("auth-gate");
const appShell = document.getElementById("app-shell");
const splashScreen = document.getElementById("splash-screen");
const authMessage = document.getElementById("auth-message");
const signInButton = document.getElementById("google-sign-in");
const signOutButton = document.getElementById("sign-out-button");
const accountEmail = document.getElementById("account-email");
let auth;
let googleProvider;
let GoogleAuthProvider;
let signInWithPopup;
let signOut;
let appStarted = false;

function showAuthMessage(text, isError = false) {
  authMessage.textContent = text;
  authMessage.classList.toggle("error", isError);
}

async function showApplication(user, accessToken) {
  if (!user) {
    appShell.hidden = true;
    authGate.hidden = false;
    accountEmail.textContent = "";
    return;
  }

  if (!accessToken) throw new Error("Google tidak memberikan izin akses Sheets dan Drive.");

  const signedInEmail = user.email?.trim().toLowerCase();
  if (signedInEmail !== allowedEmail || !user.emailVerified) {
    showAuthMessage("Akun Google ini tidak diizinkan mengakses buku kas.", true);
    await signOut(auth);
    return;
  }

  const googleApi = await import("./google-api.js");
  googleApi.setAccessToken(accessToken);
  showAuthMessage("Pilih folder bukti transaksi di Google Drive...");
  await googleApi.authorizeDriveFolder();

  authGate.hidden = true;
  appShell.hidden = false;
  accountEmail.textContent = user.email;
  if (!appStarted) {
    appStarted = true;
    try {
      await import("./app.js");
    } catch (error) {
      appStarted = false;
      appShell.hidden = true;
      authGate.hidden = false;
      showAuthMessage(`Aplikasi gagal dimuat: ${error.message}`, true);
    }
  }
}

signInButton.addEventListener("click", async () => {
  if (!auth || !googleProvider) {
    showAuthMessage("Layanan login belum siap. Periksa koneksi internet lalu muat ulang aplikasi.", true);
    return;
  }
  signInButton.disabled = true;
  showAuthMessage("Menghubungkan ke Google...");
  try {
    const result = await signInWithPopup(auth, googleProvider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    await showApplication(result.user, credential?.accessToken);
  } catch (error) {
    showAuthMessage(`Gagal masuk atau menghubungkan Google: ${error.message}`, true);
  } finally {
    signInButton.disabled = false;
  }
});

signOutButton.addEventListener("click", async () => {
  if (!auth || !signOut) return;
  signOutButton.disabled = true;
  try {
    await signOut(auth);
    const googleApi = await import("./google-api.js");
    googleApi.clearAccessToken();
    window.location.reload();
  } catch (error) {
    showAuthMessage(`Gagal keluar: ${error.message}`, true);
  } finally {
    signOutButton.disabled = false;
  }
});

async function initializeAuthentication() {
  try {
    const [appSdk, authSdk] = await Promise.all([
      import("https://www.gstatic.com/firebasejs/13.5.1/firebase-app.js"),
      import("https://www.gstatic.com/firebasejs/13.5.1/firebase-auth.js")
    ]);

    const firebaseApp = appSdk.initializeApp(firebaseConfig);
    auth = authSdk.getAuth(firebaseApp);
    GoogleAuthProvider = authSdk.GoogleAuthProvider;
    googleProvider = new authSdk.GoogleAuthProvider();
    googleProvider.setCustomParameters({ prompt: "select_account" });
    googleProvider.addScope("https://www.googleapis.com/auth/spreadsheets");
    googleProvider.addScope("https://www.googleapis.com/auth/drive.file");
    signInWithPopup = authSdk.signInWithPopup;
    signOut = authSdk.signOut;
  } catch (error) {
    showAuthMessage(`Layanan login gagal dimuat: ${error.message}`, true);
  }
}

window.setTimeout(() => {
  splashScreen.classList.add("hidden");
  window.setTimeout(() => {
    splashScreen.hidden = true;
    authGate.hidden = false;
  }, 600);
}, 3400);

initializeAuthentication();

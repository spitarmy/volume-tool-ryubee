/**
 * 立米AI Ryu兵衛 - バックエンドAPI通信モジュール
 *
 * 使い方:
 *   const jobs = await RyubeeAPI.fetchJobs();
 *   const token = await RyubeeAPI.authLogin(email, password);
 */

// ── 環境切り替え ─────────────────────────────────────────────
// ローカル開発: http://localhost:8000
// 本番Render:   https://ryubee-api-new.onrender.com
const API_BASE = (() => {
  const host = location.hostname;
  if (host === "localhost" || host === "127.0.0.1") {
    return "http://localhost:8000";
  }
  return "https://ryubee-api-v2.onrender.com";
})();

// ── 接続状態インジケータ（リトライ時に表示） ──
function showReconnectingNotice(msg) {
  let el = document.getElementById("ryubee-reconnecting-toast");
  if (!el) {
    el = document.createElement("div");
    el.id = "ryubee-reconnecting-toast";
    el.style.cssText = "position:fixed;top:12px;left:50%;transform:translateX(-50%);background:rgba(30,41,59,0.92);color:#fff;padding:8px 18px;border-radius:24px;font-size:0.8rem;font-weight:600;z-index:99999;box-shadow:0 4px 16px rgba(0,0,0,0.25);display:flex;align-items:center;gap:8px;backdrop-filter:blur(8px);transition:opacity 0.3s;";
    document.body.appendChild(el);
  }
  el.innerHTML = `<span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:#F59E0B;animation:pulse 1.2s infinite;"></span> ${msg || "☁️ サーバー通信を確認中..."}`;
  el.style.display = "flex";
  el.style.opacity = "1";
}

function hideReconnectingNotice() {
  const el = document.getElementById("ryubee-reconnecting-toast");
  if (el) {
    el.style.opacity = "0";
    setTimeout(() => { if (el) el.style.display = "none"; }, 300);
  }
}

// ── 共通フェッチラッパー ──────────────────────────────────────
async function apiFetch(path, options = {}) {
  const token = localStorage.getItem("ryubee_token");
  const headers = {
    "Content-Type": "application/json",
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(options.headers || {}),
  };

  // FormData の場合は Content-Type を削除（ブラウザに自動設定させる）
  if (options.body instanceof FormData) {
    delete headers["Content-Type"];
  }

  const maxAttempts = 4;
  const retryDelays = [1500, 3000, 5000, 8000]; // バックオフ待機

  let res;
  let lastError;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    // タイムアウト設定 (各回18秒)
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 18000);

    try {
      res = await fetch(`${API_BASE}${path}`, {
        ...options,
        headers,
        signal: controller.signal,
      });
      clearTimeout(timeoutId);

      // 502, 503, 504（Render再起動・過負荷）は一時的エラーとしてリトライ
      if ([502, 503, 504].includes(res.status) && attempt < maxAttempts - 1) {
        console.warn(`[Ryubee API] Server busy/restarting (${res.status}) on ${path}. Retrying attempt ${attempt + 1}...`);
        showReconnectingNotice("☁️ サーバー通信を維持中（自動復帰します）...");
        await new Promise(r => setTimeout(r, retryDelays[attempt]));
        continue;
      }

      hideReconnectingNotice();
      break; // 正常または通常のHTTPエラー（400番台等）ならループを抜ける

    } catch (fetchErr) {
      clearTimeout(timeoutId);
      lastError = fetchErr;
      console.warn(`[Ryubee API] Fetch attempt ${attempt + 1} failed on ${path}:`, fetchErr.message);

      if (attempt < maxAttempts - 1) {
        showReconnectingNotice("☁️ サーバーに再接続しています...");
        await new Promise(r => setTimeout(r, retryDelays[attempt]));
      } else {
        hideReconnectingNotice();
        throw new Error(`ネットワークエラー: サーバーに接続できません（${fetchErr.message}）`);
      }
    }
  }

  hideReconnectingNotice();

  if (res.status === 401) {
    // トークン期限切れ → 強制ログアウト
    localStorage.removeItem("ryubee_token");
    localStorage.removeItem("ryubee_user");
    window.location.href = "login.html";
    throw new Error("セッションが切れました。再ログインしてください。");
  }

  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    try {
      const err = await res.json();
      msg = err.detail || JSON.stringify(err);
    } catch (_) { }
    throw new Error(msg);
  }

  // 204 No Content
  if (res.status === 204) return null;

  return res.json();
}

// ── Auth ──────────────────────────────────────────────────────
const RyubeeAPI = {
  baseUrl: API_BASE,

  getToken() {
    return localStorage.getItem("ryubee_token");
  },

  getHeaders() {
    const token = this.getToken();
    return {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {})
    };
  },

  async authLogin(email, password) {
    const data = await apiFetch("/v1/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    });
    localStorage.setItem("ryubee_token", data.token);
    localStorage.setItem("ryubee_user", JSON.stringify(data.user));
    return data;
  },

  async authRegister(companyName, email, password, name = "") {
    const data = await apiFetch("/v1/auth/register", {
      method: "POST",
      body: JSON.stringify({ company_name: companyName, email, password, name }),
    });
    localStorage.setItem("ryubee_token", data.token);
    localStorage.setItem("ryubee_user", JSON.stringify(data.user));
    return data;
  },

  async authMe() {
    return apiFetch("/v1/auth/me");
  },

  authLogout() {
    localStorage.removeItem("ryubee_token");
    localStorage.removeItem("ryubee_user");
    window.location.href = "login.html";
  },

  isAdmin() {
    const userStr = localStorage.getItem("ryubee_user");
    if (!userStr) return false;
    try {
      return JSON.parse(userStr).role === "admin";
    } catch { return false; }
  },

  /** ログイン済みかチェック。未ログインなら login.html へ飛ばす */
  requireAuth() {
    const token = localStorage.getItem("ryubee_token");
    if (!token) {
      window.location.href = "login.html";
      return false;
    }
    return true;
  },

  /** 管理者権限チェック。非管理者なら pipeline.html へ飛ばす */
  requireAdmin() {
    if (!this.requireAuth()) return false;
    if (!this.isAdmin()) {
      alert("管理者権限がありません。");
      window.location.href = "pipeline.html";
      return false;
    }
    return true;
  },

  /** 現在のユーザー情報を取得（localStorageキャッシュ） */
  currentUser() {
    try {
      return JSON.parse(localStorage.getItem("ryubee_user") || "null");
    } catch {
      return null;
    }
  },

  // ── Users/Staff Management ────────────────────────────────────

  async fetchUsers() {
    return apiFetch("/v1/auth/users");
  },

  async inviteUser(email, password, name, role) {
    return apiFetch("/v1/auth/invite", {
      method: "POST",
      body: JSON.stringify({ email, password, name, role }),
    });
  },

  async updateUserRole(userId, role) {
    return apiFetch(`/v1/auth/users/${userId}/role`, {
      method: "PUT",
      body: JSON.stringify({ role }),
    });
  },


  // ── Jobs ────────────────────────────────────────────────────

  async generateRecurringJobs() {
    return await apiFetch('/v1/jobs/generate-recurring', { method: 'POST' });
  },

  async fetchJobs({ status = null, q = null, customer_id = null } = {}) {
    const params = new URLSearchParams();
    if (status) params.set("status", status);
    if (q) params.set("q", q);
    if (customer_id) params.set("customer_id", customer_id);
    const qs = params.toString();
    return apiFetch(`/v1/jobs${qs ? "?" + qs : ""}`);
  },

  async fetchJob(jobId) {
    return apiFetch(`/v1/jobs/${jobId}`);
  },

  async createJob(body) {
    return apiFetch("/v1/jobs", {
      method: "POST",
      body: JSON.stringify(body),
    });
  },

  async updateJob(jobId, body) {
    return apiFetch(`/v1/jobs/${jobId}`, {
      method: "PUT",
      body: JSON.stringify(body),
    });
  },

  async deleteJob(jobId) {
    return apiFetch(`/v1/jobs/${jobId}`, { method: "DELETE" });
  },

  // ── Settings ─────────────────────────────────────────────────

  async fetchSettings() {
    return apiFetch("/v1/settings");
  },

  async saveSettings(body) {
    return apiFetch("/v1/settings", {
      method: "PUT",
      body: JSON.stringify(body),
    });
  },

  // ── Admin ────────────────────────────────────────────────────

  async fetchAdminSummary() {
    return apiFetch("/v1/admin/summary");
  },

  async fetchSalesChart(days = 7) {
    return apiFetch(`/v1/admin/sales-chart?days=${days}`);
  },

  async fetchStaffRanking() {
    return apiFetch("/v1/admin/staff-ranking");
  },

  // ── Volume Estimate (AI) ──────────────────────────────────────

  async estimateVolume(formData) {
    return apiFetch("/v1/volume-estimate", {
      method: "POST",
      body: formData,
      headers: {}, // Content-Type は自動（FormData）
    });
  },

  // ── Invoices (請求書) ──────────────────────────────────────

  async fetchInvoices({ month = null, status = null, customer_id = null } = {}) {
    const params = new URLSearchParams();
    if (month) params.set("month", month);
    if (status) params.set("status", status);
    if (customer_id) params.set("customer_id", customer_id);
    const qs = params.toString();
    return apiFetch(`/v1/invoices${qs ? "?" + qs : ""}`);
  },

  async fetchInvoice(invoiceId) {
    return apiFetch(`/v1/invoices/${invoiceId}`);
  },

  async downloadInvoicePdf(invoiceId) {
    const token = this.getToken();
    if (!token) throw new Error("認証が必要です");
    return fetch(`${this.baseUrl}/v1/invoices/${invoiceId}/pdf`, {
      method: "GET",
      headers: { "Authorization": `Bearer ${token}` }
    }).then(async res => {
      if (!res.ok) throw new Error(await res.text());
      return res.blob();
    }).then(blob => {
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `Invoice_${invoiceId.slice(0, 6)}.pdf`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    });
  },

  async sendInvoiceEmail(invoiceId, body = { subject: "【ご請求書】送付のご案内", body: "いつも大変お世話になっております。\\n添付の通り、ご請求書を送付いたします。\\nご確認のほどよろしくお願い申し上げます。" }) {
    return apiFetch(`/v1/invoices/${invoiceId}/send`, {
      method: "POST",
      body: JSON.stringify(body)
    });
  },

  async createInvoice(body) {
    return apiFetch("/v1/invoices", {
      method: "POST",
      body: JSON.stringify(body),
    });
  },

  async updateInvoice(invoiceId, body) {
    return apiFetch(`/v1/invoices/${invoiceId}`, {
      method: "PUT",
      body: JSON.stringify(body),
    });
  },

  async updateInvoiceFull(invoiceId, body) {
    return apiFetch(`/v1/invoices/${invoiceId}/full`, {
      method: "PUT",
      body: JSON.stringify(body),
    });
  },

  async generateMonthlyInvoices(month, dueDate = null, closingDay = null) {
    return apiFetch("/v1/invoices/generate-monthly", {
      method: "POST",
      body: JSON.stringify({ month, due_date: dueDate, closing_day: closingDay ? parseInt(closingDay) : null }),
    });
  },

  async generateSubscriptionsCustom(body) {
    return apiFetch("/v1/invoices/generate-subscriptions-custom", {
      method: "POST",
      body: JSON.stringify(body),
    });
  },

  async createOcrInvoice(formData) {
    return apiFetch("/v1/invoices/ocr-create", {
      method: "POST",
      body: formData,
    });
  },

  async deleteInvoice(invoiceId) {
    return apiFetch(`/v1/invoices/${invoiceId}`, { method: "DELETE" });
  },

  async bulkDeleteInvoices(invoiceIds) {
    return apiFetch("/v1/invoices/bulk-delete", {
      method: "POST",
      body: JSON.stringify({ invoice_ids: invoiceIds })
    });
  },

  async fetchUnpaidAlerts() {
    return apiFetch("/v1/invoices/unpaid-alerts");
  },

  // ── Payments (入金・消し込み) ────────────────────────────────

  async fetchPayments() {
    return apiFetch("/v1/payments");
  },

  async registerPayment(body) {
    return apiFetch("/v1/payments", {
      method: "POST",
      body: JSON.stringify(body),
    });
  },

  // M-2: 複数請求書への一括振り分け入金
  async bulkAllocatePayment(body) {
    return apiFetch("/v1/payments/bulk-allocate", {
      method: "POST",
      body: JSON.stringify(body),
    });
  },

  // M-2: 差額承認
  async settleDifference(body) {
    return apiFetch("/v1/payments/settle-difference", {
      method: "POST",
      body: JSON.stringify(body),
    });
  },

  async deletePayment(paymentId) {
    return apiFetch(`/v1/payments/${paymentId}`, { method: "DELETE" });
  },

  // ── Pipeline (営業パイプライン) ──────────────────────────────

  async fetchPipeline() {
    return apiFetch("/v1/jobs/pipeline");
  },

  async updateJobStage(jobId, pipelineStage) {
    return apiFetch(`/v1/jobs/${jobId}`, {
      method: "PUT",
      body: JSON.stringify({ pipeline_stage: pipelineStage }),
    });
  },

  async archiveAndSubscribeJob(jobId) {
    return apiFetch(`/v1/jobs/${jobId}/archive-and-subscribe`, {
      method: "PUT"
    });
  },

  // ── Daily Reports (ドライバー日報・集計) ───────────────────

  async fetchDailyReports(month = "") {
    let url = "/v1/daily_reports";
    if (month) url += `?month=${month}`;
    return apiFetch(url);
  },

  async createDailyReport(body) {
    return apiFetch("/v1/daily_reports", {
      method: "POST",
      body: JSON.stringify(body),
    });
  },

  async deleteDailyReport(reportId) {
    return apiFetch(`/v1/daily_reports/${reportId}`, { method: "DELETE" });
  },

  // ── Customers (顧客管理) ────────────────────────────────────

  async fetchCustomers(search = null) {
    let url = "/v1/customers?limit=2000";
    if (search) url += `&search=${encodeURIComponent(search)}`;
    const res = await apiFetch(url);
    // 後方互換: 配列 or {items} どちらでも対応
    return Array.isArray(res) ? res : (res.items || []);
  },

  async fetchCustomer(customerId) {
    return apiFetch(`/v1/customers/${customerId}`);
  },

  async createCustomer(body) {
    return apiFetch("/v1/customers", {
      method: "POST",
      body: JSON.stringify(body),
    });
  },

  async updateCustomer(customerId, body) {
    return apiFetch(`/v1/customers/${customerId}`, {
      method: "PUT",
      body: JSON.stringify(body),
    });
  },

  async deleteCustomer(customerId) {
    return apiFetch(`/v1/customers/${customerId}`, { method: "DELETE" });
  },

  async bulkDeleteCustomers(customerIds) {
    return apiFetch("/v1/customers/bulk-delete", {
      method: "POST",
      body: JSON.stringify({ customer_ids: customerIds })
    });
  },

  async fetchCustomerHistory(customerId) {
    return apiFetch(`/v1/customers/${customerId}/history`);
  },

  async addCustomerHistory(customerId, text, eventType) {
    return apiFetch(`/v1/customers/${customerId}/history`, {
      method: "POST",
      body: JSON.stringify({ event_type: eventType, description: text }),
    });
  },

  // ── Manifests (マニフェスト) ─────────────────────────────────

  async fetchManifests({ waste_category = null, status = null } = {}) {
    const params = new URLSearchParams();
    if (waste_category) params.set("waste_category", waste_category);
    if (status) params.set("status", status);
    const qs = params.toString();
    return apiFetch(`/v1/manifests${qs ? "?" + qs : ""}`);
  },

  async createManifest(body) {
    return apiFetch("/v1/manifests", {
      method: "POST",
      body: JSON.stringify(body),
    });
  },

  async updateManifest(manifestId, body) {
    return apiFetch(`/v1/manifests/${manifestId}`, {
      method: "PUT",
      body: JSON.stringify(body),
    });
  },

  async fetchManifestsOverdue() {
    return apiFetch("/v1/manifests/overdue");
  },

  // ── Estimate → Invoice (見積→請求変換) ───────────────────────

  async createInvoiceFromEstimate(jobId) {
    return apiFetch(`/v1/invoices/from-estimate/${jobId}`, {
      method: "POST",
    });
  },

  async createInvoiceAndCollectCash(jobId) {
    return apiFetch(`/v1/invoices/cash-collection/${jobId}`, {
      method: "POST",
    });
  },

  // ── Job Comments (コメント) ──────────────────────────────────

  async fetchComments(jobId) {
    return apiFetch(`/v1/jobs/${jobId}/comments`);
  },

  async postComment(jobId, content) {
    return apiFetch(`/v1/jobs/${jobId}/comments`, {
      method: "POST",
      body: JSON.stringify({ content }),
    });
  },

  // ── Job Photos (写真アップロード) ────────────────────────────
  async uploadJobPhotos(jobId, files) {
    const formData = new FormData();
    for (const f of files) {
      formData.append("images", f);
    }
    const token = localStorage.getItem("ryubee_token");
    const res = await fetch(`${API_BASE}/v1/jobs/${jobId}/photos`, {
      method: "POST",
      headers: { "Authorization": `Bearer ${token}` },
      body: formData,
    });
    if (!res.ok) throw new Error(await res.text());
    return res.json();
  },

  // ── 見積書アップロード解析 ────────────────────────────────────
  async parseEstimateFile(file) {
    const formData = new FormData();
    formData.append("file", file);
    return apiFetch("/v1/jobs/parse-estimate", {
      method: "POST",
      body: formData,
    });
  },

  // ── Bank (銀行入金取込) ─────────────────────────────────────

  async uploadBankCSV(file, bankType = "kyoto") {
    const formData = new FormData();
    formData.append("file", file);
    formData.append("bank_type", bankType);
    const token = localStorage.getItem("ryubee_token");
    const resp = await fetch(`${API_BASE}/v1/bank/upload`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: formData,
    });
    if (!resp.ok) throw new Error(await resp.text());
    return resp.json();
  },

  async bankAutoMatch() {
    return apiFetch("/v1/bank/auto-match", { method: "POST" });
  },

  async fetchUnmatchedTransactions() {
    return apiFetch("/v1/bank/unmatched");
  },

  async fetchBankTransactions() {
    return apiFetch("/v1/bank/transactions");
  },

  async bankManualMatch(transactionId, invoiceId) {
    return apiFetch("/v1/bank/manual-match", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ transaction_id: transactionId, invoice_id: invoiceId }),
    });
  },

  async bankUndoMatch(transactionId) {
    return apiFetch("/v1/bank/undo-match", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ transaction_id: transactionId }),
    });
  },

  async fetchAuditLogs() {
    return apiFetch("/v1/bank/audit-logs");
  },

  // ── freee連携 ───────────────────────────────────────────────

  async freeeAuthUrl() {
    return apiFetch("/v1/freee/auth-url");
  },

  async freeeCallback(code) {
    return apiFetch(`/v1/freee/callback?code=${code}`, { method: "POST" });
  },

  async freeeStatus() {
    return apiFetch("/v1/freee/status");
  },

  async freeSyncInvoice(invoiceId) {
    return apiFetch(`/v1/freee/sync-invoice/${invoiceId}`, { method: "POST" });
  },
  // ── Settings (会社設定・メール) ──────────────────────────────
  async fetchSettings() {
    return apiFetch("/v1/settings");
  },
  async updateSettings(body) {
    return apiFetch("/v1/settings", {
      method: "PUT",
      body: JSON.stringify(body),
    });
  },

  // ── Item Templates (品目雛形) ────────────────────────────
  async fetchTemplates() {
    return apiFetch("/v1/templates");
  },
  async createTemplate(body) {
    return apiFetch("/v1/templates", {
      method: "POST",
      body: JSON.stringify(body),
    });
  },
  async updateTemplate(id, body) {
    return apiFetch(`/v1/templates/${id}`, {
      method: "PUT",
      body: JSON.stringify(body),
    });
  },
  async deleteTemplate(id) {
    return apiFetch(`/v1/templates/${id}`, {
      method: "DELETE",
    });
  },

  // ── Automated Reminders (未入金メール) ─────────────────
  async sendUnpaidReminders() {
    return apiFetch("/v1/invoices/send-reminders", { method: "POST" });
  },

  // ── Vehicles (車両管理) ──────────────────────────────────
  async fetchVehicles() {
    return apiFetch("/v1/vehicles");
  },
  async createVehicle(body) {
    return apiFetch("/v1/vehicles", { method: "POST", body: JSON.stringify(body) });
  },
  async updateVehicle(id, body) {
    return apiFetch(`/v1/vehicles/${id}`, { method: "PUT", body: JSON.stringify(body) });
  },
  async deleteVehicle(id) {
    return apiFetch(`/v1/vehicles/${id}`, { method: "DELETE" });
  },

  // ── Permits (許可証管理) ─────────────────────────────────
  async fetchPermits() {
    return apiFetch("/v1/permits");
  },
  async createPermit(body) {
    return apiFetch("/v1/permits", { method: "POST", body: JSON.stringify(body) });
  },
  async updatePermit(id, body) {
    return apiFetch(`/v1/permits/${id}`, { method: "PUT", body: JSON.stringify(body) });
  },
  async deletePermit(id) {
    return apiFetch(`/v1/permits/${id}`, { method: "DELETE" });
  },

  // ── Waste Contracts (産廃3社契約) ────────────────────────
  async fetchWasteContracts() {
    return apiFetch("/v1/waste-contracts");
  },
  async createWasteContract(body) {
    return apiFetch("/v1/waste-contracts", { method: "POST", body: JSON.stringify(body) });
  },
  async updateWasteContract(id, body) {
    return apiFetch(`/v1/waste-contracts/${id}`, { method: "PUT", body: JSON.stringify(body) });
  },
  async deleteWasteContract(id) {
    return apiFetch(`/v1/waste-contracts/${id}`, { method: "DELETE" });
  },

  // ── Company Data Alerts (更新期限アラート) ───────────────
  async fetchCompanyDataAlerts() {
    return apiFetch("/v1/company-data/alerts");
  },

  // ── Vehicle Records (車両履歴: 修理/事故/車検) ──────────
  async fetchVehicleRecords(vehicleId) {
    return apiFetch(`/v1/vehicles/${vehicleId}/records`);
  },
  async createVehicleRecord(vehicleId, formData) {
    const token = localStorage.getItem("ryubee_token");
    const res = await fetch(`${API_BASE}/v1/vehicles/${vehicleId}/records`, {
      method: "POST",
      headers: { "Authorization": `Bearer ${token}` },
      body: formData,  // FormData (not JSON)
    });
    if (!res.ok) throw new Error(await res.text());
    return res.json();
  },
  async deleteVehicleRecord(vehicleId, recordId) {
    return apiFetch(`/v1/vehicles/${vehicleId}/records/${recordId}`, { method: "DELETE" });
  },

  // ── Training Materials (研修資料) ────────────────────────
  async fetchTrainingMaterials() {
    return apiFetch("/v1/training-materials");
  },
  async createTrainingMaterial(formData) {
    const token = localStorage.getItem("ryubee_token");
    const res = await fetch(`${API_BASE}/v1/training-materials`, {
      method: "POST",
      headers: { "Authorization": `Bearer ${token}` },
      body: formData,
    });
    if (!res.ok) throw new Error(await res.text());
    return res.json();
  },
  async deleteTrainingMaterial(id) {
    return apiFetch(`/v1/training-materials/${id}`, { method: "DELETE" });
  },

  // ── 繰越処理 ──────────────────────────────────────────
  async carryoverInvoices(sourceMonth, targetMonth) {
    return apiFetch("/v1/invoices/carryover", {
      method: "POST",
      body: JSON.stringify({ source_month: sourceMonth, target_month: targetMonth }),
    });
  },

  // ── 口座振替 ──────────────────────────────────────────
  async previewAutoDebit(month) {
    return apiFetch(`/v1/auto-debit/preview?month=${month}`);
  },
  async generateAutoDebitCsv(invoiceIds, debitDate, opts = {}) {
    const token = localStorage.getItem("ryubee_token");
    const res = await fetch(`${API_BASE}/v1/auto-debit/generate`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Authorization": `Bearer ${token}` },
      body: JSON.stringify({ invoice_ids: invoiceIds, debit_date: debitDate, ...opts }),
    });
    if (!res.ok) {
      const errText = await res.text();
      throw new Error(errText);
    }
    // CSVレスポンスの場合はBlobとしてダウンロード
    const contentType = res.headers.get("content-type") || "";
    if (contentType.includes("text/csv")) {
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `auto_debit_${debitDate}.csv`;
      a.click();
      URL.revokeObjectURL(url);
      return { generated: parseInt(res.headers.get("x-generated-count") || "0"), skipped: parseInt(res.headers.get("x-skipped-count") || "0") };
    }
    return res.json();
  },
  async importAutoDebitResult(file) {
    const token = localStorage.getItem("ryubee_token");
    const formData = new FormData();
    formData.append("file", file);
    const res = await fetch(`${API_BASE}/v1/auto-debit/import-result`, {
      method: "POST",
      headers: { "Authorization": `Bearer ${token}` },
      body: formData,
    });
    if (!res.ok) throw new Error(await res.text());
    return res.json();
  },

  // ── Users ──────────────────────────────────────────────────
  async fetchUsers() {
    return apiFetch("/v1/auth/users");
  },

  // ── Calendar Events ───────────────────────────────────────
  async fetchCalendarEvents(month, userFilter = null) {
    let url = `/v1/calendar/events?month=${month}`;
    if (userFilter) url += `&user_filter=${userFilter}`;
    return apiFetch(url);
  },

  async createCalendarEvent(data) {
    return apiFetch("/v1/calendar/events", {
      method: "POST",
      body: JSON.stringify(data),
    });
  },

  async updateCalendarEvent(id, data) {
    return apiFetch(`/v1/calendar/events/${id}`, {
      method: "PUT",
      body: JSON.stringify(data),
    });
  },

  async deleteCalendarEvent(id) {
    return apiFetch(`/v1/calendar/events/${id}`, {
      method: "DELETE",
    });
  },

  // ── Customer Contracts (顧客別処分先契約) ─────────────────
  async fetchCustomerContracts(customerId) {
    return apiFetch(`/v1/customers/${customerId}/contracts`);
  },
  async createCustomerContract(customerId, body) {
    return apiFetch(`/v1/customers/${customerId}/contracts`, {
      method: "POST",
      body: JSON.stringify(body),
    });
  },
  async updateCustomerContract(customerId, contractId, body) {
    return apiFetch(`/v1/customers/${customerId}/contracts/${contractId}`, {
      method: "PUT",
      body: JSON.stringify(body),
    });
  },
  async deleteCustomerContract(customerId, contractId) {
    return apiFetch(`/v1/customers/${customerId}/contracts/${contractId}`, { method: "DELETE" });
  },

  async generateContractPDF(customerId, contractId) {
    return apiFetch(`/v1/customers/${customerId}/contracts/${contractId}/generate-pdf`, { method: "POST" });
  },

  async uploadContractPDF(customerId, contractId, file) {
    const formData = new FormData();
    formData.append("file", file);
    const token = localStorage.getItem("ryubee_token");
    const res = await fetch(`${API_BASE}/v1/customers/${customerId}/contracts/${contractId}/upload-pdf`, {
      method: "POST",
      headers: { "Authorization": `Bearer ${token}` },
      body: formData,
    });
    if (!res.ok) throw new Error(await res.text());
    return res.json();
  },

  async downloadContractPDF(customerId, contractId) {
    // Returns blob
    const token = localStorage.getItem("ryubee_token");
    const res = await fetch(`${API_BASE}/v1/customers/${customerId}/contracts/${contractId}/pdf`, {
      headers: { "Authorization": `Bearer ${token}` },
    });
    if (!res.ok) throw new Error(await res.text());
    return res.blob();
  },

  // ── Photo URL Helper ──────────────────────────────────────
  /**
   * 写真URLを解決する。
   * - /uploads/... のような相対パスはバックエンドの完全URLに変換
   * - data:image/... (base64) やhttps://... はそのまま返す
   */
  resolvePhotoUrl(url) {
    if (!url) return '';
    if (url.startsWith('data:') || url.startsWith('http://') || url.startsWith('https://')) {
      return url;
    }
    if (url.startsWith('/uploads/')) {
      return API_BASE + url;
    }
    return url;
  },

  /**
   * 写真URL配列を一括解決する
   */
  resolvePhotoUrls(photos) {
    if (!Array.isArray(photos)) return [];
    return photos.map(p => this.resolvePhotoUrl(p));
  },
  // ── 処分業者マスター (Disposal Companies) ──
  async fetchDisposalCompanies() {
    return apiFetch('/v1/disposal-companies/');
  },
  async createDisposalCompany(data) {
    return apiFetch('/v1/disposal-companies/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data)
    });
  },
  async updateDisposalCompany(id, data) {
    return apiFetch(`/v1/disposal-companies/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data)
    });
  },
  async deleteDisposalCompany(id) {
    return apiFetch(`/v1/disposal-companies/${id}`, { method: 'DELETE' });
  },
  async uploadDisposalCompanyPermit(id, file) {
    const formData = new FormData();
    formData.append('file', file);
    return apiFetch(`/v1/disposal-companies/${id}/upload-permit`, {
      method: 'POST',
      body: formData
    });
  }
};

// グローバルに公開
window.RyubeeAPI = RyubeeAPI;


// ── 全画面共通：ログインユーザー表示 ＆ ログアウト／アカウント切替 UI ──
(function initRyubeeAccountSwitcher() {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  const pageName = (location.pathname.split('/').pop() || '').toLowerCase();
  if (pageName === 'login.html' || pageName === 'contract-form.html' || pageName === 'invoice.html') return;

  function injectStyles() {
    if (document.getElementById('ryubee-account-switcher-style')) return;
    const style = document.createElement('style');
    style.id = 'ryubee-account-switcher-style';
    style.textContent = `
      .ryubee-user-bar-mobile {
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 6px 14px;
        background: #0F172A;
        color: #F8FAFC;
        font-size: 0.78rem;
        flex-shrink: 0;
        z-index: 250;
      }
      .ryubee-user-bar-mobile .rub-info {
        display: flex;
        align-items: center;
        gap: 6px;
        min-width: 0;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .ryubee-user-bar-mobile .rub-btn {
        background: rgba(255,255,255,0.14);
        color: #fff;
        border: 1px solid rgba(255,255,255,0.25);
        border-radius: 6px;
        padding: 3px 10px;
        font-size: 0.72rem;
        font-weight: 700;
        cursor: pointer;
        white-space: nowrap;
        flex-shrink: 0;
      }
      .ryubee-user-bar-mobile .rub-btn:hover { background: rgba(255,255,255,0.25); }

      .ryubee-sidebar-account {
        display: none;
      }
      @media (min-width: 768px) {
        .ryubee-user-bar-mobile { display: none !important; }
        .ryubee-sidebar-account {
          display: flex;
          flex-direction: column;
          gap: 8px;
          margin-top: auto;
          padding: 12px;
          background: #F8FAFC;
          border: 1px solid #E2E8F0;
          border-radius: 12px;
          font-size: 0.78rem;
          color: #1E293B;
        }
        .ryubee-sidebar-account .rsa-name {
          font-weight: 800;
          font-size: 0.85rem;
          color: #0F172A;
          display: flex;
          align-items: center;
          gap: 6px;
          word-break: break-all;
        }
        .ryubee-sidebar-account .rsa-email {
          font-size: 0.7rem;
          color: #64748B;
          word-break: break-all;
        }
        .ryubee-sidebar-account .rsa-btn {
          width: 100%;
          padding: 6px 8px;
          border-radius: 8px;
          border: 1px solid #CBD5E1;
          background: #fff;
          color: #DC2626;
          font-size: 0.75rem;
          font-weight: 700;
          cursor: pointer;
          text-align: center;
          transition: background 0.15s;
        }
        .ryubee-sidebar-account .rsa-btn:hover {
          background: #FEF2F2;
          border-color: #FCA5A5;
        }
      }
      @media print {
        .ryubee-user-bar-mobile, .ryubee-sidebar-account, .ryubee-float-account {
          display: none !important;
        }
      }
    `;
    document.head.appendChild(style);
  }

  function handleAccountSwitch() {
    const u = RyubeeAPI.currentUser();
    const label = u ? (u.name || u.email || '現在のアカウント') : '現在のアカウント';
    if (confirm(`現在「${label}」でログイン中です。\nログアウトして別のアカウントに切り替えますか？`)) {
      RyubeeAPI.authLogout();
    }
  }

  function renderAccountUI(user) {
    if (!localStorage.getItem('ryubee_token')) return;
    injectStyles();
    const displayName = (user && (user.name || user.email)) || 'ログイン中';
    const email = (user && user.email) || '';
    const roleLabel = (user && user.role === 'admin') ? '管理者' : 'スタッフ';

    // 1. モバイル用スリムバー（body最上部に配置）
    let mobileBar = document.getElementById('ryubee-account-switcher-init');
    if (!mobileBar) {
      mobileBar = document.createElement('div');
      mobileBar.id = 'ryubee-account-switcher-init';
      mobileBar.className = 'ryubee-user-bar-mobile';
      document.body.insertBefore(mobileBar, document.body.firstChild);
    }
    mobileBar.innerHTML = `
      <div class="rub-info">
        <span>👤</span>
        <strong>${String(displayName).replace(/</g, '&lt;')}</strong>
        <span style="opacity:0.7;font-size:0.68rem;">(${roleLabel})</span>
      </div>
      <button type="button" class="rub-btn" id="rubSwitchBtn">🔄 切替 / ログアウト</button>
    `;
    const mBtn = mobileBar.querySelector('#rubSwitchBtn');
    if (mBtn) mBtn.onclick = handleAccountSwitch;

    // 2. PCサイドバー（.bottom-nav）があればその下部に常設、なければ右上フローティング
    const nav = document.querySelector('nav.bottom-nav');
    if (nav) {
      let card = nav.querySelector('.ryubee-sidebar-account');
      if (!card) {
        card = document.createElement('div');
        card.className = 'ryubee-sidebar-account';
        nav.appendChild(card);
      }
      card.innerHTML = `
        <div class="rsa-name"><span>👤</span><span>${String(displayName).replace(/</g, '&lt;')}</span></div>
        ${email && email !== displayName ? `<div class="rsa-email">${String(email).replace(/</g, '&lt;')}</div>` : ''}
        <div style="font-size:0.68rem;color:#475569;background:#E2E8F0;padding:2px 6px;border-radius:4px;align-self:flex-start;font-weight:700;">${roleLabel}</div>
        <button type="button" class="rsa-btn" id="rsaSwitchBtn">🔄 担当者切替 / ログアウト</button>
      `;
      const sBtn = card.querySelector('#rsaSwitchBtn');
      if (sBtn) sBtn.onclick = handleAccountSwitch;
    } else {
      // .bottom-nav がないページではモバイルバーをPCでも表示
      mobileBar.style.setProperty('display', 'flex', 'important');
    }
  }

  document.addEventListener('DOMContentLoaded', async () => {
    if (!localStorage.getItem('ryubee_token')) return;
    const cached = RyubeeAPI.currentUser();
    renderAccountUI(cached);
    // ユーザー名が未取得または最新確認のため /v1/auth/me を非同期取得
    try {
      const me = await RyubeeAPI.authMe();
      if (me && (me.id || me.email || me.name)) {
        localStorage.setItem('ryubee_user', JSON.stringify(me));
        renderAccountUI(me);
      }
    } catch (e) { /* 通信エラー時はキャッシュ表示を維持 */ }
  });
})();

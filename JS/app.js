(() => {
  "use strict";

  const API = "api/index.php";
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  const currencyNames = { SAR: "ر.س", USD: "$", AED: "د.إ", EGP: "ج.م" };
  const paymentNames = { cash: "نقدي", bank_transfer: "تحويل بنكي", electronic: "إلكتروني", credit: "آجل" };
  const state = { csrf: "", user: null, currency: "SAR", products: [], dashboard: null, sales: [], users: [], toastTimer: null, paymentTouched: false, demo: false, demoData: null };
  const roleNames = { admin: "مدير النظام", warehouse_manager: "مدير المخازن", sales: "موظف المبيعات", purchasing: "موظف المشتريات", accountant: "المحاسب" };

  function localDate(daysAgo, hour = 11) {
    const value = new Date();
    value.setDate(value.getDate() - daysAgo);
    const datePart = `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, "0")}-${String(value.getDate()).padStart(2, "0")}`;
    return `${datePart} ${String(hour).padStart(2, "0")}:20:00`;
  }

  function createDemoData() {
    return {
      salesTotal: 78450,
      profit: 16230,
      salesCount: 126,
      nextInvoice: 1047,
      products: [
        { id: 1, name: "قهوة عربية 250 جم", sku: "CF-001", category: "قهوة", cost_price: 32, selling_price: 49, quantity: 8, reorder_level: 10, units_sold_90d: 92 },
        { id: 2, name: "شاي أخضر فاخر", sku: "TH-014", category: "مشروبات", cost_price: 18, selling_price: 29, quantity: 18, reorder_level: 8, units_sold_90d: 54 },
        { id: 3, name: "تمر سكري 1 كجم", sku: "DT-008", category: "تمور", cost_price: 24, selling_price: 38, quantity: 12, reorder_level: 7, units_sold_90d: 37 },
        { id: 4, name: "أكواب ورقية - 50 حبة", sku: "CP-020", category: "مستلزمات", cost_price: 12, selling_price: 20, quantity: 0, reorder_level: 5, units_sold_90d: 31 },
        { id: 5, name: "حليب مبخر", sku: "ML-006", category: "ألبان", cost_price: 7, selling_price: 11, quantity: 4, reorder_level: 10, units_sold_90d: 45 },
        { id: 6, name: "سكر بني 500 جم", sku: "SG-011", category: "مواد غذائية", cost_price: 9, selling_price: 15, quantity: 23, reorder_level: 8, units_sold_90d: 28 },
        { id: 7, name: "شوكولاتة داكنة", sku: "CH-003", category: "حلويات", cost_price: 14, selling_price: 24, quantity: 3, reorder_level: 5, units_sold_90d: 66 },
        { id: 8, name: "مياه معدنية - كرتون", sku: "WT-005", category: "مشروبات", cost_price: 10, selling_price: 16, quantity: 36, reorder_level: 10, units_sold_90d: 41 }
      ],
      sales: [
        { invoice_number: "INV-1046", customer: "مخبز السنابل", payment_method: "bank_transfer", total_amount: 1240, amount_paid: 1240, status: "paid", created_at: localDate(0, 10) },
        { invoice_number: "INV-1045", customer: "سارة محمود", payment_method: "cash", total_amount: 385, amount_paid: 385, status: "paid", created_at: localDate(0, 9) },
        { invoice_number: "INV-1044", customer: "عميل نقدي", payment_method: "cash", total_amount: 760, amount_paid: 400, status: "partial", created_at: localDate(1, 15) },
        { invoice_number: "INV-1043", customer: "مؤسسة الندى", payment_method: "electronic", total_amount: 2180, amount_paid: 2180, status: "paid", created_at: localDate(2, 12) },
        { invoice_number: "INV-1042", customer: "عميل نقدي", payment_method: "cash", total_amount: 540, amount_paid: 540, status: "paid", created_at: localDate(3, 13) },
        { invoice_number: "INV-1041", customer: "محمد علي", payment_method: "credit", total_amount: 890, amount_paid: 0, status: "unpaid", created_at: localDate(4, 11) }
      ],
      users: [
        { id: 1, name: "مريم أحمد", email: "demo@rifd.local", role: "admin", role_label: "مدير النظام", created_at: localDate(30) }
      ]
    };
  }

  function demoApi(action, options = {}) {
    const data = state.demoData;
    if (action === "logout") return Promise.resolve({ ok: true });
    if (action === "products" && !options.method) {
      const search = String(options.query?.search || "").toLocaleLowerCase();
      return Promise.resolve({ products: data.products.filter(product => `${product.name} ${product.sku}`.toLocaleLowerCase().includes(search)) });
    }
    if (action === "products" && options.method === "POST") {
      const input = options.body;
      const product = { ...input, id: Math.max(0, ...data.products.map(item => item.id)) + 1, category: input.category || "غير مصنف", barcode: "", units_sold_90d: 0 };
      data.products.push(product);
      return Promise.resolve({ ok: true, product_id: product.id });
    }
    if (action === "sales" && !options.method) {
      const search = String(options.query?.search || "").toLocaleLowerCase();
      return Promise.resolve({ sales: data.sales.filter(sale => `${sale.invoice_number} ${sale.customer}`.toLocaleLowerCase().includes(search)) });
    }
    if (action === "sales" && options.method === "POST") {
      const input = options.body;
      let total = 0;
      let cost = 0;
      const quantities = new Map();
      for (const item of input.items) {
        const quantity = Number(item.quantity);
        if (!Number.isInteger(quantity) || quantity < 1) throw new Error("أدخل كمية صحيحة لكل منتج.");
        const productId = Number(item.product_id);
        quantities.set(productId, (quantities.get(productId) || 0) + quantity);
      }
      for (const [productId, quantity] of quantities) {
        const product = data.products.find(entry => entry.id === productId);
        if (!product || Number(product.quantity) < quantity) throw new Error("الكمية المتاحة لا تكفي في وضع العرض.");
        total += Number(product.selling_price) * quantity;
        cost += Number(product.cost_price) * quantity;
      }
      const paid = Number(input.amount_paid);
      if (!Number.isFinite(paid) || paid < 0 || paid > total) throw new Error("راجع المبلغ المدفوع في الفاتورة.");
      for (const [productId, quantity] of quantities) {
        const product = data.products.find(entry => entry.id === productId);
        product.quantity -= quantity;
        product.units_sold_90d += quantity;
      }
      const invoiceNumber = `DEMO-${data.nextInvoice++}`;
      data.sales.unshift({
        invoice_number: invoiceNumber,
        customer: input.customer_name || "عميل نقدي",
        payment_method: input.payment_method,
        total_amount: total,
        amount_paid: paid,
        status: paid >= total ? "paid" : paid > 0 ? "partial" : "unpaid",
        created_at: localDate(0, new Date().getHours())
      });
      data.salesTotal += total;
      data.profit += total - cost;
      data.salesCount += 1;
      return Promise.resolve({ ok: true, invoice_number: invoiceNumber, total: total.toFixed(2) });
    }
    if (action === "users" && !options.method) {
      return Promise.resolve({ users: [...data.users] });
    }
    if (action === "users" && options.method === "POST") {
      const input = options.body;
      if (data.users.some(user => user.email.toLocaleLowerCase() === String(input.email).toLocaleLowerCase())) {
        return Promise.reject(new Error("هذا البريد الإلكتروني مسجل بالفعل في بيانات العرض."));
      }
      const newUser = {
        id: Math.max(0, ...data.users.map(user => user.id)) + 1,
        name: input.name,
        email: input.email,
        role: input.role,
        role_label: roleNames[input.role],
        created_at: localDate(0)
      };
      data.users.unshift(newUser);
      return Promise.resolve({ ok: true, user_id: newUser.id });
    }
    if (action === "dashboard") {
      const lowStock = data.products.filter(product => Number(product.quantity) <= Number(product.reorder_level));
      const lowRows = lowStock.map(product => ({ id: product.id, name: product.name, sku: product.sku, reorder_level: product.reorder_level, quantity: product.quantity }));
      const totalQuantity = data.products.reduce((sum, product) => sum + Number(product.quantity), 0);
      const inventoryValue = data.products.reduce((sum, product) => sum + Number(product.quantity) * Number(product.cost_price), 0);
      const daily = Array.from({ length: 7 }, (_, index) => ({
        date: localDate(6 - index).slice(0, 10),
        sales: [4200, 5900, 3700, 7600, 6400, 9100, 5200][index],
        profit: [1200, 1800, 1050, 2300, 1900, 2800, 1550][index]
      }));
      return Promise.resolve({
        summary: { sales: data.salesTotal, profit: data.profit, inventory_value: inventoryValue, total_quantity: totalQuantity, product_count: data.products.length, low_stock_count: lowRows.length, sales_count: data.salesCount },
        daily,
        low_stock: lowRows,
        recent_sales: data.sales.slice(0, 6),
        alerts: lowRows.slice(0, 4).map(product => ({
          type: Number(product.quantity) === 0 ? "danger" : "warning",
          title: Number(product.quantity) === 0 ? "نفدت الكمية" : "كمية منخفضة",
          message: `${product.name} — المتوفر ${product.quantity} من ${product.reorder_level}`
        }))
      });
    }
    if (action === "insights") {
      const top = [...data.products].sort((a, b) => b.units_sold_90d - a.units_sold_90d).slice(0, 5);
      const risks = data.products
        .map(product => {
          const dailyDemand = Number(product.units_sold_90d) / 90;
          return { ...product, estimated_days_until_stockout: dailyDemand ? Number(product.quantity) / dailyDemand : null, suggested_reorder_quantity: Math.max(0, Math.ceil(dailyDemand * 30) - Number(product.quantity)) };
        })
        .filter(product => product.estimated_days_until_stockout !== null && product.estimated_days_until_stockout <= 21)
        .sort((a, b) => a.estimated_days_until_stockout - b.estimated_days_until_stockout);
      return Promise.resolve({
        top_products: top.map(product => ({ name: product.name, units_sold_90d: product.units_sold_90d })),
        stock_risks: risks.map(product => ({ name: product.name, estimated_days_until_stockout: product.estimated_days_until_stockout, suggested_reorder_quantity: product.suggested_reorder_quantity }))
      });
    }
    return Promise.reject(new Error("العملية غير متاحة في وضع العرض."));
  }

  async function api(action, options = {}) {
    if (state.demo) return demoApi(action, options);
    const url = new URL(API, window.location.href);
    url.searchParams.set("action", action);
    Object.entries(options.query || {}).forEach(([key, value]) => url.searchParams.set(key, value));
    const headers = { Accept: "application/json" };
    if (options.body !== undefined) headers["Content-Type"] = "application/json";
    if (options.method && options.method !== "GET" && state.csrf) headers["X-CSRF-Token"] = state.csrf;
    const response = await fetch(url, {
      method: options.method || "GET",
      headers,
      credentials: "same-origin",
      body: options.body === undefined ? undefined : JSON.stringify(options.body)
    });
    let payload;
    try {
      payload = await response.json();
    } catch {
      throw new Error("استجابة الخادم غير صالحة. شغّل المشروع عبر خادم PHP.");
    }
    if (!response.ok) {
      if (response.status === 401 && action !== "login") showLogin();
      throw new Error(payload.error || "تعذر إكمال الطلب. تحقق من اتصال الخادم.");
    }
    return payload;
  }

  function showLogin() {
    state.demo = false;
    state.demoData = null;
    $("#demo-banner").hidden = true;
    $("#app-shell").hidden = true;
    $("#login-screen").hidden = false;
  }

  function showApp(session) {
    if (!session?.user || !session.csrf_token) {
      throw new Error("استجابة الخادم غير مكتملة. تحقق من إعداد واجهة PHP.");
    }
    state.csrf = session.csrf_token;
    state.user = session.user;
    state.currency = /^[A-Z]{3}$/.test(session.currency || "") ? session.currency : "SAR";
    const name = session.user.name || "مستخدم";
    $("#user-name").textContent = name;
    $("#greeting-name").textContent = name.split(/\s+/)[0];
    $("#user-role").textContent = roleNames[session.user.role] || session.user.role_label || "مستخدم";
    $("#users-nav").hidden = session.user.role !== "admin";
    $("#workspace-name").textContent = "نشاطي التجاري";
    $("#storage-note").textContent = state.demo ? "بيانات العرض لا تُحفظ" : "بياناتك محفوظة بأمان";
    $("#app-shell").hidden = false;
    $("#login-screen").hidden = true;
    $("#demo-banner").hidden = !state.demo;
    refresh();
  }

  function money(value) {
    const amount = Number(value || 0);
    return `${new Intl.NumberFormat("ar-SA", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(amount)} ${currencyNames[state.currency] || state.currency}`;
  }

  function number(value) {
    return new Intl.NumberFormat("ar-SA").format(Number(value || 0));
  }

  function date(value) {
    if (!value) return "—";
    const parsed = new Date(String(value).replace(" ", "T"));
    return Number.isNaN(parsed.getTime()) ? "—" : new Intl.DateTimeFormat("ar-SA", { day: "numeric", month: "short" }).format(parsed);
  }

  function escapeText(value) {
    return String(value ?? "").replace(/[&<>"']/g, character => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;"
    })[character]);
  }

  function toast(message, error = false) {
    const node = $("#toast");
    node.textContent = message;
    node.style.background = error ? "#a53e49" : "";
    node.classList.add("visible");
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => node.classList.remove("visible"), 2800);
  }

  async function refresh() {
    await Promise.allSettled([loadDashboard(), loadProducts(), loadSales(), loadInsights()]);
  }

  async function loadDashboard() {
    try {
      const days = $("#date-range").value;
      state.dashboard = await api("dashboard", { query: { days } });
      renderDashboard();
    } catch (error) {
      toast(error.message, true);
    }
  }

  async function loadProducts(search = "") {
    try {
      const result = await api("products", { query: { search } });
      state.products = result.products || [];
      $("#nav-product-count").textContent = number(state.products.length);
      renderProducts();
      renderLowStock(state.dashboard?.low_stock || []);
    } catch (error) {
      if (error.message) toast(error.message, true);
    }
  }

  async function loadSales(search = "") {
    try {
      const result = await api("sales", { query: { search } });
      state.sales = result.sales || [];
      renderSales();
    } catch (error) {
      if (error.message) toast(error.message, true);
    }
  }

  async function loadUsers() {
    try {
      const result = await api("users");
      state.users = result.users || [];
      renderUsers();
      return true;
    } catch (error) {
      toast(error.message, true);
      return false;
    }
  }

  async function loadInsights() {
    const target = $("#smart-insights");
    try {
      const result = await api("insights");
      target.replaceChildren();
      const top = result.top_products || [];
      const risks = result.stock_risks || [];
      const summary = document.createElement("p");
      summary.textContent = top.length
        ? `الأكثر طلبًا: ${top.slice(0, 3).map(item => item.name).join("، ")}.`
        : "لا تتوفر مبيعات كافية لتحديد المنتجات الأكثر طلبًا حتى الآن.";
      target.append(summary);
      if (risks.length) {
        const risk = document.createElement("p");
        risk.textContent = `يوصى بمراجعة إعادة الطلب: ${risks.slice(0, 3).map(item => `${item.name} (نحو ${number(item.estimated_days_until_stockout)} يوم)`).join("، ")}.`;
        target.append(risk);
      } else {
        const stable = document.createElement("p");
        stable.textContent = "لا توجد توقعات بنفاد قريب للمنتجات ذات سجل مبيعات.";
        target.append(stable);
      }
    } catch (error) {
      target.textContent = error.message;
    }
  }

  function setText(selector, value) {
    $(selector).textContent = value;
  }

  function renderDashboard() {
    if (!state.dashboard) return;
    const summary = state.dashboard.summary || {};
    setText("#stat-sales", money(summary.sales));
    setText("#stat-profit", money(summary.profit));
    setText("#stat-warehouse-value", money(summary.inventory_value));
    setText("#stat-quantity", number(summary.total_quantity));
    setText("#stat-products", number(summary.product_count));
    setText("#stat-low-stock", `${number(summary.low_stock_count)} منخفض`);
    setText("#stat-sales-change", `${number(summary.sales_count)} فاتورة`);
    renderRecentSales(state.dashboard.recent_sales || []);
    renderLowStock(state.dashboard.low_stock || []);
    renderAlerts(state.dashboard.alerts || []);
    renderChart(state.dashboard.daily || []);
  }

  function statusLabel(status) {
    if (status === "paid") return ["مدفوعة", "status-pill"];
    if (status === "partial") return ["مدفوعة جزئيًا", "status-pill status-partial"];
    if (status === "cancelled") return ["ملغاة", "status-pill status-out"];
    return ["غير مدفوعة", "status-pill status-unpaid"];
  }

  function statusTag(status) {
    const [label, className] = statusLabel(status);
    return `<span class="${className}">${label}</span>`;
  }

  function renderRecentSales(sales) {
    const body = $("#recent-sales");
    body.replaceChildren();
    $("#sales-empty").hidden = sales.length > 0;
    for (const sale of sales) {
      const row = document.createElement("tr");
      row.innerHTML = `<td>${escapeText(sale.invoice_number)}</td><td>${escapeText(sale.customer)}</td><td>${date(sale.created_at)}</td><td>${escapeText(paymentNames[sale.payment_method] || sale.payment_method)}</td><td>${money(sale.total_amount)}</td><td>${statusTag(sale.status)}</td>`;
      body.append(row);
    }
  }

  function renderLowStock(products) {
    const list = $("#low-stock-list");
    if (!list) return;
    list.replaceChildren();
    $("#low-stock-empty").hidden = products.length > 0;
    for (const product of products.slice(0, 5)) {
      const row = document.createElement("div");
      row.className = "low-stock-row";
      const thumb = document.createElement("span");
      thumb.className = "product-thumb";
      thumb.textContent = escapeText(product.name).trim().charAt(0) || "م";
      const copy = document.createElement("span");
      copy.className = "product-copy";
      const title = document.createElement("strong");
      title.textContent = product.name;
      const caption = document.createElement("small");
      caption.textContent = product.sku || "بدون رمز";
      copy.append(title, caption);
      const level = document.createElement("span");
      level.className = `stock-level${Number(product.quantity) === 0 ? " out" : ""}`;
      level.textContent = `${number(product.quantity)} متبقي`;
      row.append(thumb, copy, level);
      list.append(row);
    }
  }

  function renderAlerts(alerts) {
    const list = $("#alerts-list");
    list.replaceChildren();
    $("#alert-count").textContent = number(alerts.length);
    $("#notification-dot").hidden = alerts.length === 0;
    if (!alerts.length) {
      const empty = document.createElement("div");
      empty.className = "empty-state compact";
      empty.textContent = "لا توجد تنبيهات في الوقت الحالي.";
      list.append(empty);
      return;
    }
    for (const alert of alerts.slice(0, 4)) {
      const row = document.createElement("div");
      row.className = "alert-row";
      const icon = document.createElement("span");
      icon.className = `alert-symbol${alert.type === "danger" ? " danger" : ""}`;
      icon.textContent = alert.type === "danger" ? "!" : "⌁";
      const copy = document.createElement("span");
      const title = document.createElement("strong");
      title.textContent = alert.title;
      const detail = document.createElement("small");
      detail.textContent = alert.message;
      copy.append(title, detail);
      row.append(icon, copy);
      list.append(row);
    }
  }

  function renderChart(rows) {
    const canvas = $("#sales-chart");
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const ratio = window.devicePixelRatio || 1;
    canvas.width = Math.round(rect.width * ratio);
    canvas.height = Math.round(rect.height * ratio);
    const context = canvas.getContext("2d");
    context.scale(ratio, ratio);
    const width = rect.width;
    const height = rect.height;
    const values = rows.length ? rows : [];
    const max = Math.max(1, ...values.flatMap(item => [Number(item.sales), Number(item.profit)]));
    const padding = { top: 10, bottom: 8, left: 3, right: 3 };
    const plotHeight = height - padding.top - padding.bottom;
    const plotWidth = width - padding.left - padding.right;
    const line = (key, color) => {
      if (!values.length) return;
      context.beginPath();
      context.lineWidth = 2;
      context.strokeStyle = color;
      context.lineJoin = "round";
      values.forEach((item, index) => {
        const x = padding.left + (values.length < 2 ? plotWidth / 2 : (index / (values.length - 1)) * plotWidth);
        const y = padding.top + plotHeight - (Number(item[key]) / max) * plotHeight;
        if (index === 0) context.moveTo(x, y);
        else context.lineTo(x, y);
      });
      context.stroke();
      values.forEach((item, index) => {
        const x = padding.left + (values.length < 2 ? plotWidth / 2 : (index / (values.length - 1)) * plotWidth);
        const y = padding.top + plotHeight - (Number(item[key]) / max) * plotHeight;
        context.beginPath();
        context.fillStyle = color;
        context.arc(x, y, 2.4, 0, Math.PI * 2);
        context.fill();
      });
    };
    line("sales", "#7166e8");
    line("profit", "#55c5a2");
    const labels = $("#chart-x-labels");
    labels.replaceChildren();
    const picks = values.length <= 6 ? values : values.filter((_, index) => index % Math.ceil(values.length / 6) === 0);
    for (const item of picks.slice(-6)) {
      const label = document.createElement("span");
      label.textContent = date(item.date);
      labels.append(label);
    }
    const yLabels = $$(".chart-y-labels span");
    [1, 0.66, 0.33, 0].forEach((ratioValue, index) => {
      yLabels[index].textContent = money(max * ratioValue).split(" ")[0];
    });
  }

  function renderProducts() {
    const search = ($("#product-search")?.value || "").trim().toLocaleLowerCase();
    const filter = $("#stock-filter")?.value || "all";
    const products = state.products.filter(product => {
      const text = `${product.name} ${product.sku || ""} ${product.barcode || ""}`.toLocaleLowerCase();
      const matches = text.includes(search);
      const quantity = Number(product.quantity);
      const low = quantity <= Number(product.reorder_level);
      return matches && (filter === "all" || (filter === "low" && low) || (filter === "out" && quantity === 0));
    });
    const body = $("#products-table");
    body.replaceChildren();
    $("#products-empty").hidden = products.length > 0;
    for (const product of products) {
      const quantity = Number(product.quantity);
      const low = quantity <= Number(product.reorder_level);
      const row = document.createElement("tr");
      row.innerHTML = `<td><span class="table-product"><span class="product-thumb">${escapeText(product.name).trim().charAt(0) || "م"}</span><span>${escapeText(product.name)}</span></span></td><td>${escapeText(product.sku || "—")}</td><td>${escapeText(product.category)}</td><td class="price-cell">${money(product.cost_price)}</td><td class="price-cell">${money(product.selling_price)}</td><td>${number(quantity)}</td><td>${low ? `<span class="status-pill status-low">${quantity === 0 ? "نفدت الكمية" : "كمية منخفضة"}</span>` : '<span class="status-pill">متوفر</span>'}</td>`;
      body.append(row);
    }
  }

  function renderSales() {
    const query = ($("#sales-search")?.value || "").trim().toLocaleLowerCase();
    const sales = state.sales.filter(sale => `${sale.invoice_number} ${sale.customer}`.toLocaleLowerCase().includes(query));
    const body = $("#sales-table");
    body.replaceChildren();
    $("#all-sales-empty").hidden = sales.length > 0;
    for (const sale of sales) {
      const row = document.createElement("tr");
      row.innerHTML = `<td>${escapeText(sale.invoice_number)}</td><td>${escapeText(sale.customer)}</td><td>${date(sale.created_at)}</td><td>${escapeText(paymentNames[sale.payment_method] || sale.payment_method)}</td><td>${money(sale.total_amount)}</td><td>${money(sale.amount_paid)}</td><td>${statusTag(sale.status)}</td>`;
      body.append(row);
    }
  }

  function renderUsers() {
    const body = $("#users-table");
    body.replaceChildren();
    $("#users-empty").hidden = state.users.length > 0;
    for (const user of state.users) {
      const row = document.createElement("tr");
      for (const value of [user.name, user.email, roleNames[user.role] || user.role_label || user.role, date(user.created_at)]) {
        const cell = document.createElement("td");
        cell.textContent = value;
        row.append(cell);
      }
      body.append(row);
    }
  }

  function navigate(page) {
    const target = $(`#page-${page}`);
    if (!target) return;
    $$(".page-section").forEach(section => { section.hidden = section !== target; });
    $$(".nav-item").forEach(item => item.classList.toggle("active", item.dataset.page === page));
    const active = $(`.nav-item[data-page="${page}"]`);
    $("#breadcrumb-current").textContent = active ? active.textContent.trim() : "لوحة التحكم";
    $("#sidebar").classList.remove("open");
    if (page === "products") loadProducts();
    if (page === "sales") loadSales();
    if (page === "users") loadUsers();
  }

  function openProductDialog() {
    $("#product-form").reset();
    $("#product-error").textContent = "";
    $("#product-dialog").showModal();
  }

  function addSaleLine() {
    const available = state.products.filter(product => Number(product.quantity) > 0);
    if (!available.length) {
      toast("لا توجد منتجات متاحة للبيع. أضف مخزونًا أولًا.", true);
      return;
    }
    const row = document.createElement("div");
    row.className = "sale-line";
    const productLabel = document.createElement("label");
    productLabel.textContent = "المنتج";
    const select = document.createElement("select");
    select.required = true;
    for (const product of available) {
      const option = document.createElement("option");
      option.value = product.id;
      option.textContent = `${product.name} — ${money(product.selling_price)} (متاح ${number(product.quantity)})`;
      option.dataset.price = product.selling_price;
      option.dataset.quantity = product.quantity;
      select.append(option);
    }
    productLabel.append(select);
    const quantityLabel = document.createElement("label");
    quantityLabel.textContent = "الكمية";
    const quantity = document.createElement("input");
    quantity.type = "number";
    quantity.min = "1";
    quantity.max = select.selectedOptions[0].dataset.quantity;
    quantity.value = "1";
    quantity.required = true;
    quantity.addEventListener("input", updateSaleTotal);
    quantityLabel.append(quantity);
    const priceLabel = document.createElement("label");
    priceLabel.textContent = "السعر";
    const price = document.createElement("input");
    price.type = "text";
    price.readOnly = true;
    price.value = money(select.selectedOptions[0].dataset.price);
    priceLabel.append(price);
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "remove-line";
    remove.textContent = "×";
    remove.setAttribute("aria-label", "حذف المنتج من الفاتورة");
    remove.addEventListener("click", () => { row.remove(); updateSaleTotal(); });
    select.addEventListener("change", () => {
      quantity.max = select.selectedOptions[0].dataset.quantity;
      price.value = money(select.selectedOptions[0].dataset.price);
      updateSaleTotal();
    });
    row.append(productLabel, quantityLabel, priceLabel, remove);
    $("#sale-lines").append(row);
    updateSaleTotal();
  }

  function updateSaleTotal() {
    let total = 0;
    $$(".sale-line").forEach(row => {
      const select = $("select", row);
      const quantity = Number($('input[type="number"]', row).value);
      total += Number(select.selectedOptions[0]?.dataset.price || 0) * (Number.isFinite(quantity) && quantity > 0 ? quantity : 0);
    });
    $("#sale-total").textContent = money(total);
    if (!state.paymentTouched) $("#sale-form [name=amount_paid]").value = total.toFixed(2);
  }

  function openSaleDialog() {
    $("#sale-form").reset();
    $("#sale-error").textContent = "";
    $("#sale-lines").replaceChildren();
    state.paymentTouched = false;
    if (!state.products.length) {
      loadProducts().then(() => {
        if (!state.products.length) return;
        addSaleLine();
        $("#sale-dialog").showModal();
      });
      return;
    }
    addSaleLine();
    $("#sale-dialog").showModal();
  }

  async function submitProduct(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = Object.fromEntries(new FormData(form).entries());
    data.quantity = Number(data.quantity);
    data.reorder_level = Number(data.reorder_level);
    data.cost_price = Number(data.cost_price);
    data.selling_price = Number(data.selling_price);
    const error = $("#product-error");
    error.textContent = "";
    try {
      await api("products", { method: "POST", body: data });
      $("#product-dialog").close();
      toast("تمت إضافة المنتج بنجاح.");
      await Promise.all([loadProducts(), loadDashboard()]);
    } catch (problem) {
      error.textContent = problem.message;
    }
  }

  async function submitSale(event) {
    event.preventDefault();
    const lines = $$(".sale-line");
    const items = lines.map(row => ({
      product_id: Number($("select", row).value),
      quantity: Number($('input[type="number"]', row).value)
    }));
    if (!items.length || items.some(item => !Number.isInteger(item.quantity) || item.quantity < 1)) {
      $("#sale-error").textContent = "أدخل منتجًا وكمية صحيحة لكل بند.";
      return;
    }
    const form = new FormData(event.currentTarget);
    const error = $("#sale-error");
    error.textContent = "";
    try {
      const result = await api("sales", {
        method: "POST",
        body: {
          customer_name: form.get("customer_name"),
          payment_method: form.get("payment_method"),
          amount_paid: Number(form.get("amount_paid")),
          items
        }
      });
      $("#sale-dialog").close();
      toast(`تم اعتماد الفاتورة ${result.invoice_number}`);
      await Promise.all([loadProducts(), loadDashboard(), loadSales()]);
    } catch (problem) {
      error.textContent = problem.message;
    }
  }

  async function submitUser(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = Object.fromEntries(new FormData(form).entries());
    const error = $("#user-error");
    error.textContent = "";
    try {
      await api("users", { method: "POST", body: values });
      $("#user-dialog").close();
      form.reset();
      const loaded = await loadUsers();
      if (loaded) toast(state.demo ? "أُضيف المستخدم للعرض التجريبي فقط." : "تم إنشاء حساب المستخدم.");
      else toast("تم إنشاء الحساب، لكن تعذر تحديث قائمة المستخدمين.", true);
    } catch (problem) {
      error.textContent = problem.message;
    }
  }

  async function login(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const error = $("#login-error");
    error.textContent = "";
    try {
      const result = await api("login", {
        method: "POST",
        body: { email: form.get("email"), password: form.get("password") }
      });
      showApp({ ...result, currency: "SAR" });
    } catch (problem) {
      error.textContent = problem.message;
    }
  }

  function startDemo() {
    state.demo = true;
    state.demoData = createDemoData();
    state.csrf = "demo-session";
    $("#toast").classList.remove("visible");
    $("#toast").textContent = "";
    showApp({
      user: { name: "مريم أحمد", role: "admin", role_label: "حساب العرض" },
      csrf_token: state.csrf,
      currency: "SAR"
    });
  }

  function bindEvents() {
    document.addEventListener("click", event => {
      const pageButton = event.target.closest("[data-page]");
      if (pageButton) {
        event.preventDefault();
        navigate(pageButton.dataset.page);
      }
      const actionButton = event.target.closest("[data-action]");
      if (actionButton?.dataset.action === "new-sale") openSaleDialog();
      const closeButton = event.target.closest("[data-close]");
      if (closeButton) $(`#${closeButton.dataset.close}`).close();
    });
    $("#login-form").addEventListener("submit", login);
    $("#demo-login").addEventListener("click", startDemo);
    $("#exit-demo").addEventListener("click", showLogin);
    $("#product-form").addEventListener("submit", submitProduct);
    $("#sale-form").addEventListener("submit", submitSale);
    $("#user-form").addEventListener("submit", submitUser);
    $("#add-product-button").addEventListener("click", openProductDialog);
    $("#new-sale-button").addEventListener("click", openSaleDialog);
    $("#add-sale-item").addEventListener("click", addSaleLine);
    $("#add-user-button").addEventListener("click", () => {
      $("#user-form").reset();
      $("#user-error").textContent = "";
      $("#user-dialog").showModal();
    });
    $("#date-range").addEventListener("change", loadDashboard);
    $("#refresh-button").addEventListener("click", refresh);
    $("#product-search").addEventListener("input", renderProducts);
    $("#stock-filter").addEventListener("change", renderProducts);
    $("#sales-search").addEventListener("input", renderSales);
    $("#theme-toggle").addEventListener("click", () => {
      document.body.classList.toggle("dark");
      localStorage.setItem("rifd-theme", document.body.classList.contains("dark") ? "dark" : "light");
    });
    $("#menu-button").addEventListener("click", () => $("#sidebar").classList.toggle("open"));
    $("#profile-button").addEventListener("click", async () => {
      if (!window.confirm("هل تريد تسجيل الخروج؟")) return;
      try {
        await api("logout", { method: "POST", body: {} });
        state.csrf = "";
        showLogin();
      } catch (error) {
        toast(error.message, true);
      }
    });
    $("#sale-form [name=amount_paid]").addEventListener("input", () => { state.paymentTouched = true; });
    $("#sale-form [name=payment_method]").addEventListener("change", event => {
      if (event.currentTarget.value === "credit") {
        $("#sale-form [name=amount_paid]").value = "0";
        state.paymentTouched = true;
      }
    });
    $("#notification-button").addEventListener("click", () => {
      navigate("dashboard");
      $("#alerts-list").scrollIntoView({ behavior: "smooth", block: "center" });
    });
    window.addEventListener("resize", () => {
      if (!$("#page-dashboard").hidden) renderChart(state.dashboard?.daily || []);
    });
  }

  async function initialize() {
    bindEvents();
    if (localStorage.getItem("rifd-theme") === "dark") document.body.classList.add("dark");
    if (new URLSearchParams(window.location.search).get("demo") === "1") {
      startDemo();
      return;
    }
    if (window.location.protocol === "file:") {
      showLogin();
      return;
    }
    try {
      showApp(await api("session"));
    } catch (error) {
      if (error.message && !error.message.includes("يلزم تسجيل الدخول")) toast(error.message, true);
      showLogin();
    }
  }

  initialize();
})();

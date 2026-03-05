import { useState, useEffect, useCallback, useMemo, useRef } from "react";

// ─── Constants ────────────────────────────────────────────────────────────────
const MONTHS_FR = ["Janvier","Février","Mars","Avril","Mai","Juin","Juillet","Août","Septembre","Octobre","Novembre","Décembre"];

const DEFAULT_CATEGORIES = {
  fixed: ["Internet","Eau","Électricité","Téléphone","Gym","Assurance","Loyer","Essence","Spotify","Netflix"],
  variable: ["Courses","Restaurant","Éducation","Loisirs","Shopping","Transport","Sorties","Santé","Divers","Beauté","Essence","Anniversaire"],
  savings: ["Voyage","Épargne précaution"],
  debts: ["Réserve d'argent","Crédit conso","Boule de neige"],
};

const genId = () => Math.random().toString(36).slice(2, 10);

const createEmptyMonth = (ym) => ({
  id: ym,
  previousBalance: 0,
  income: [{ id: genId(), label: "Salaire", budgeted: 0, actual: 0 }],
  fixedExpenses: DEFAULT_CATEGORIES.fixed.map(c => ({ id: genId(), label: c, category: c, budgeted: 0, actual: 0, paid: false })),
  variableExpensesBudget: DEFAULT_CATEGORIES.variable.map(c => ({ id: genId(), label: c, category: c, budgeted: 0, actual: 0 })),
  transactions: [],
  savings: DEFAULT_CATEGORIES.savings.map(c => ({ id: genId(), label: c, budgeted: 0, actual: 0 })),
  debts: DEFAULT_CATEGORIES.debts.map(c => ({ id: genId(), label: c, budgeted: 0, actual: 0 })),
});

const createEmptyPatrimoine = (year) => ({
  year,
  objective: 10000,
  actifs: { "Livret A": Array(12).fill(0), "LDDS": Array(12).fill(0), "Compte courant": Array(12).fill(0) },
  passifs: { "Crédit conso": Array(12).fill(0) },
});

const fmt = (n) => new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR", minimumFractionDigits: 0, maximumFractionDigits: 0 }).format(n || 0);
const fmtDec = (n) => new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR", minimumFractionDigits: 2 }).format(n || 0);

// ─── IndexedDB Helper ─────────────────────────────────────────────────────────
const DB_NAME = "budget_pwa_db";
const DB_VERSION = 1;

const openDB = () => new Promise((resolve, reject) => {
  if (typeof indexedDB === "undefined") { resolve(null); return; }
  const req = indexedDB.open(DB_NAME, DB_VERSION);
  req.onupgradeneeded = (e) => {
    const db = e.target.result;
    if (!db.objectStoreNames.contains("months")) db.createObjectStore("months", { keyPath: "id" });
    if (!db.objectStoreNames.contains("patrimoine")) db.createObjectStore("patrimoine", { keyPath: "year" });
    if (!db.objectStoreNames.contains("settings")) db.createObjectStore("settings", { keyPath: "key" });
  };
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
});

const dbGet = async (store, key) => {
  const db = await openDB();
  if (!db) return null;
  return new Promise((res, rej) => {
    const tx = db.transaction(store, "readonly");
    const r = tx.objectStore(store).get(key);
    r.onsuccess = () => res(r.result || null);
    r.onerror = () => rej(r.error);
  });
};

const dbPut = async (store, data) => {
  const db = await openDB();
  if (!db) return;
  return new Promise((res, rej) => {
    const tx = db.transaction(store, "readwrite");
    tx.objectStore(store).put(data);
    tx.oncomplete = () => res();
    tx.onerror = () => rej(tx.error);
  });
};

const dbGetAll = async (store) => {
  const db = await openDB();
  if (!db) return [];
  return new Promise((res, rej) => {
    const tx = db.transaction(store, "readonly");
    const r = tx.objectStore(store).getAll();
    r.onsuccess = () => res(r.result || []);
    r.onerror = () => rej(r.error);
  });
};

// ─── Google Drive Sync ────────────────────────────────────────────────────────
const GDRIVE_FILE_NAME = "budget_pwa_data.json";
const SCOPES = "https://www.googleapis.com/auth/drive.file";

const initGoogleAuth = (clientId) => {
  return new Promise((resolve) => {
    if (!window.google) { resolve(null); return; }
    const tokenClient = window.google.accounts.oauth2.initTokenClient({
      client_id: clientId,
      scope: SCOPES,
      callback: () => {},
    });
    resolve(tokenClient);
  });
};

// ─── Components ───────────────────────────────────────────────────────────────

// Number input with gold underline
const CurrencyInput = ({ value, onChange, placeholder = "0", className = "" }) => (
  <input
    type="number"
    inputMode="decimal"
    step="0.01"
    value={value || ""}
    onChange={(e) => onChange(parseFloat(e.target.value) || 0)}
    placeholder={placeholder}
    className={`bg-transparent border-b border-amber-900/40 focus:border-amber-400 outline-none text-right w-24 py-1 px-1 text-amber-50 placeholder-amber-800 transition-colors ${className}`}
  />
);

const Checkbox = ({ checked, onChange }) => (
  <button onClick={() => onChange(!checked)}
    className={`w-5 h-5 rounded border-2 flex items-center justify-center transition-all ${checked ? "bg-amber-500 border-amber-500" : "border-amber-700 hover:border-amber-500"}`}>
    {checked && <svg className="w-3 h-3 text-gray-950" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={3}><path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" /></svg>}
  </button>
);

const SectionTitle = ({ children, icon }) => (
  <h2 className="flex items-center gap-2 text-amber-400 font-semibold text-sm uppercase tracking-[0.2em] mb-4">
    <span className="text-lg">{icon}</span>{children}
  </h2>
);

const StatCard = ({ label, value, accent = false, negative = false }) => (
  <div className={`rounded-xl p-4 ${accent ? "bg-gradient-to-br from-amber-500/20 to-amber-700/10 border border-amber-500/30" : "bg-gray-800/60 border border-gray-700/40"}`}>
    <div className="text-xs text-amber-500/70 uppercase tracking-wider mb-1">{label}</div>
    <div className={`text-xl font-bold ${negative ? "text-red-400" : accent ? "text-amber-300" : "text-amber-50"}`}>{fmtDec(value)}</div>
  </div>
);

const TabButton = ({ active, onClick, children, icon }) => (
  <button onClick={onClick}
    className={`flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium transition-all whitespace-nowrap ${active ? "bg-amber-500/20 text-amber-300 shadow-lg shadow-amber-500/5" : "text-gray-500 hover:text-amber-400 hover:bg-gray-800/50"}`}>
    <span>{icon}</span><span className="hidden sm:inline">{children}</span>
  </button>
);

// ─── Dashboard ────────────────────────────────────────────────────────────────
const Dashboard = ({ data, onChange }) => {
  const totals = useMemo(() => {
    const incBudget = data.income.reduce((s, i) => s + (i.budgeted || 0), 0);
    const incActual = data.income.reduce((s, i) => s + (i.actual || 0), 0);
    const fixBudget = data.fixedExpenses.reduce((s, i) => s + (i.budgeted || 0), 0);
    const fixActual = data.fixedExpenses.reduce((s, i) => s + (i.actual || 0), 0);
    const varBudget = data.variableExpensesBudget.reduce((s, i) => s + (i.budgeted || 0), 0);
    const varActual = data.transactions.reduce((s, t) => s + (t.amount || 0), 0);
    const savBudget = data.savings.reduce((s, i) => s + (i.budgeted || 0), 0);
    const savActual = data.savings.reduce((s, i) => s + (i.actual || 0), 0);
    const debtBudget = data.debts.reduce((s, i) => s + (i.budgeted || 0), 0);
    const debtActual = data.debts.reduce((s, i) => s + (i.actual || 0), 0);
    const totalOutBudget = fixBudget + varBudget + savBudget + debtBudget;
    const totalOutActual = fixActual + varActual + savActual + debtActual;
    const remainBudget = data.previousBalance + incBudget - totalOutBudget;
    const remainActual = data.previousBalance + incActual - totalOutActual;
    const fixedPaid = data.fixedExpenses.filter(e => e.paid).length;
    const fixedTotal = data.fixedExpenses.filter(e => e.budgeted > 0).length;
    return { incBudget, incActual, fixBudget, fixActual, varBudget, varActual, savBudget, savActual, debtBudget, debtActual, totalOutBudget, totalOutActual, remainBudget, remainActual, fixedPaid, fixedTotal };
  }, [data]);

  const pctSpent = totals.incActual > 0 ? Math.min(100, ((totals.totalOutActual) / totals.incActual) * 100) : 0;

  return (
    <div className="space-y-6">
      {/* Main balance card */}
      <div className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-gray-800 via-gray-850 to-gray-900 border border-amber-500/20 p-6">
        <div className="absolute top-0 right-0 w-40 h-40 bg-amber-500/5 rounded-full -translate-y-1/2 translate-x-1/2" />
        <div className="absolute bottom-0 left-0 w-24 h-24 bg-amber-500/5 rounded-full translate-y-1/2 -translate-x-1/2" />
        <div className="relative">
          <div className="text-xs text-amber-500/70 uppercase tracking-[0.25em] mb-1">Montant restant</div>
          <div className={`text-4xl font-bold mb-4 ${totals.remainActual >= 0 ? "text-amber-300" : "text-red-400"}`}>{fmtDec(totals.remainActual)}</div>
          <div className="flex items-center gap-2 mb-2">
            <div className="flex-1 h-2 bg-gray-700 rounded-full overflow-hidden">
              <div className="h-full rounded-full transition-all duration-700 bg-gradient-to-r from-amber-500 to-amber-300" style={{ width: `${pctSpent}%` }} />
            </div>
            <span className="text-xs text-amber-500/70">{pctSpent.toFixed(0)}%</span>
          </div>
          <div className="flex justify-between text-xs text-gray-500">
            <span>Dépensé : {fmtDec(totals.totalOutActual)}</span>
            <span>Budget : {fmtDec(totals.incBudget)}</span>
          </div>
        </div>
      </div>

      {/* Solde précédent */}
      <div className="flex items-center gap-3 bg-gray-800/40 rounded-xl p-3 border border-gray-700/30">
        <span className="text-amber-500">↩</span>
        <span className="text-sm text-gray-400 flex-1">Solde mois précédent</span>
        <CurrencyInput value={data.previousBalance} onChange={(v) => onChange({ ...data, previousBalance: v })} className="w-28" />
        <span className="text-amber-500/60 text-sm">€</span>
      </div>

      {/* Summary grid */}
      <div className="grid grid-cols-2 gap-3">
        <StatCard label="Revenus (réel)" value={totals.incActual} accent />
        <StatCard label="Factures" value={totals.fixActual} negative={totals.fixActual > totals.fixBudget} />
        <StatCard label="Dépenses var." value={totals.varActual} negative={totals.varActual > totals.varBudget} />
        <StatCard label="Épargne" value={totals.savActual} />
        <StatCard label="Dettes" value={totals.debtActual} />
        <StatCard label={`Fixes payées`} value={`${totals.fixedPaid}/${totals.fixedTotal}`} />
      </div>

      {/* Répartition */}
      <div className="bg-gray-800/40 rounded-xl p-4 border border-gray-700/30">
        <div className="text-xs text-amber-500/70 uppercase tracking-wider mb-3">Répartition budget vs réel</div>
        {[
          { label: "Factures", budget: totals.fixBudget, actual: totals.fixActual, color: "bg-blue-500" },
          { label: "Dépenses", budget: totals.varBudget, actual: totals.varActual, color: "bg-purple-500" },
          { label: "Épargnes", budget: totals.savBudget, actual: totals.savActual, color: "bg-emerald-500" },
          { label: "Dettes", budget: totals.debtBudget, actual: totals.debtActual, color: "bg-red-400" },
        ].map(({ label, budget, actual, color }) => {
          const max = Math.max(budget, actual, 1);
          return (
            <div key={label} className="mb-3">
              <div className="flex justify-between text-xs mb-1">
                <span className="text-gray-400">{label}</span>
                <span className="text-gray-500">{fmt(actual)} / {fmt(budget)}</span>
              </div>
              <div className="relative h-3 bg-gray-700 rounded-full overflow-hidden">
                <div className={`absolute h-full ${color} opacity-30 rounded-full`} style={{ width: `${(budget / max) * 100}%` }} />
                <div className={`absolute h-full ${color} rounded-full transition-all duration-500`} style={{ width: `${(actual / max) * 100}%` }} />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};

// ─── Income ───────────────────────────────────────────────────────────────────
const IncomeSection = ({ data, onChange }) => {
  const addRow = () => onChange({ ...data, income: [...data.income, { id: genId(), label: "", budgeted: 0, actual: 0 }] });
  const update = (id, field, val) => onChange({ ...data, income: data.income.map(i => i.id === id ? { ...i, [field]: val } : i) });
  const remove = (id) => onChange({ ...data, income: data.income.filter(i => i.id !== id) });
  const total = (f) => data.income.reduce((s, i) => s + (i[f] || 0), 0);

  return (
    <div className="space-y-4">
      <SectionTitle icon="💰">Revenus</SectionTitle>
      <div className="overflow-x-auto">
        <div className="min-w-[400px]">
          <div className="grid grid-cols-[1fr,100px,100px,40px] gap-2 text-xs text-amber-500/60 uppercase tracking-wider mb-2 px-1">
            <span>Libellé</span><span className="text-right">Budget</span><span className="text-right">Réel</span><span />
          </div>
          {data.income.map(row => (
            <div key={row.id} className="grid grid-cols-[1fr,100px,100px,40px] gap-2 items-center bg-gray-800/30 rounded-lg p-2 mb-1.5 border border-gray-700/20">
              <input value={row.label} onChange={e => update(row.id, "label", e.target.value)} className="bg-transparent text-amber-50 outline-none text-sm" placeholder="Libellé" />
              <CurrencyInput value={row.budgeted} onChange={v => update(row.id, "budgeted", v)} />
              <CurrencyInput value={row.actual} onChange={v => update(row.id, "actual", v)} />
              <button onClick={() => remove(row.id)} className="text-gray-600 hover:text-red-400 text-lg">×</button>
            </div>
          ))}
          <div className="grid grid-cols-[1fr,100px,100px,40px] gap-2 mt-2 px-2 pt-2 border-t border-amber-500/20">
            <span className="text-sm font-semibold text-amber-400">TOTAL</span>
            <span className="text-right text-sm text-amber-300">{fmt(total("budgeted"))}</span>
            <span className="text-right text-sm text-amber-300">{fmt(total("actual"))}</span>
            <span />
          </div>
        </div>
      </div>
      <button onClick={addRow} className="flex items-center gap-1.5 text-xs text-amber-500 hover:text-amber-300 transition-colors">
        <span className="text-lg">+</span> Ajouter un revenu
      </button>
    </div>
  );
};

// ─── Fixed Expenses ───────────────────────────────────────────────────────────
const FixedExpenses = ({ data, onChange, categories }) => {
  const addRow = (cat = "") => onChange({ ...data, fixedExpenses: [...data.fixedExpenses, { id: genId(), label: cat, category: cat, budgeted: 0, actual: 0, paid: false }] });
  const update = (id, field, val) => onChange({ ...data, fixedExpenses: data.fixedExpenses.map(i => i.id === id ? { ...i, [field]: val } : i) });
  const remove = (id) => onChange({ ...data, fixedExpenses: data.fixedExpenses.filter(i => i.id !== id) });
  const total = (f) => data.fixedExpenses.reduce((s, i) => s + (i[f] || 0), 0);
  const [showAdd, setShowAdd] = useState(false);
  const [newCat, setNewCat] = useState("");

  return (
    <div className="space-y-4">
      <SectionTitle icon="📋">Dépenses fixes</SectionTitle>
      <div className="overflow-x-auto">
        <div className="min-w-[480px]">
          <div className="grid grid-cols-[32px,1fr,100px,100px,40px] gap-2 text-xs text-amber-500/60 uppercase tracking-wider mb-2 px-1">
            <span>✓</span><span>Catégorie</span><span className="text-right">Budget</span><span className="text-right">Réel</span><span />
          </div>
          {data.fixedExpenses.map(row => (
            <div key={row.id} className={`grid grid-cols-[32px,1fr,100px,100px,40px] gap-2 items-center rounded-lg p-2 mb-1.5 border transition-all ${row.paid ? "bg-amber-500/5 border-amber-500/20" : "bg-gray-800/30 border-gray-700/20"}`}>
              <Checkbox checked={row.paid} onChange={v => update(row.id, "paid", v)} />
              <select value={row.category} onChange={e => { update(row.id, "category", e.target.value); update(row.id, "label", e.target.value); }}
                className="bg-transparent text-amber-50 text-sm outline-none cursor-pointer">
                <option value="" className="bg-gray-900">— Choisir —</option>
                {categories.fixed.map(c => <option key={c} value={c} className="bg-gray-900">{c}</option>)}
              </select>
              <CurrencyInput value={row.budgeted} onChange={v => update(row.id, "budgeted", v)} />
              <CurrencyInput value={row.actual} onChange={v => update(row.id, "actual", v)} />
              <button onClick={() => remove(row.id)} className="text-gray-600 hover:text-red-400 text-lg">×</button>
            </div>
          ))}
          <div className="grid grid-cols-[32px,1fr,100px,100px,40px] gap-2 mt-2 px-2 pt-2 border-t border-amber-500/20">
            <span /><span className="text-sm font-semibold text-amber-400">TOTAL</span>
            <span className="text-right text-sm text-amber-300">{fmt(total("budgeted"))}</span>
            <span className="text-right text-sm text-amber-300">{fmt(total("actual"))}</span>
            <span />
          </div>
        </div>
      </div>
      <div className="flex items-center gap-2">
        <button onClick={() => setShowAdd(true)} className="flex items-center gap-1.5 text-xs text-amber-500 hover:text-amber-300 transition-colors">
          <span className="text-lg">+</span> Ajouter une charge
        </button>
      </div>
      {showAdd && (
        <div className="flex items-center gap-2 bg-gray-800/50 p-3 rounded-lg">
          <select value={newCat} onChange={e => setNewCat(e.target.value)} className="flex-1 bg-gray-900 text-amber-50 rounded px-2 py-1 text-sm border border-gray-700">
            <option value="">Catégorie existante…</option>
            {categories.fixed.filter(c => !data.fixedExpenses.find(e => e.category === c)).map(c => <option key={c} value={c}>{c}</option>)}
          </select>
          <input value={newCat} onChange={e => setNewCat(e.target.value)} placeholder="ou saisir…" className="flex-1 bg-gray-900 text-amber-50 rounded px-2 py-1 text-sm border border-gray-700 outline-none focus:border-amber-500" />
          <button onClick={() => { if (newCat) { addRow(newCat); setNewCat(""); setShowAdd(false); }}} className="bg-amber-500 text-gray-950 px-3 py-1 rounded text-xs font-bold hover:bg-amber-400">OK</button>
          <button onClick={() => setShowAdd(false)} className="text-gray-500 hover:text-gray-300 text-xs">Annuler</button>
        </div>
      )}
    </div>
  );
};

// ─── Variable Expenses Budget + Transactions ──────────────────────────────────
const VariableExpenses = ({ data, onChange, categories }) => {
  const [newTx, setNewTx] = useState({ date: new Date().toISOString().slice(0, 10), amount: "", category: "", notes: "" });

  const updateBudget = (id, field, val) => onChange({ ...data, variableExpensesBudget: data.variableExpensesBudget.map(i => i.id === id ? { ...i, [field]: val } : i) });
  const addBudgetRow = (cat) => onChange({ ...data, variableExpensesBudget: [...data.variableExpensesBudget, { id: genId(), label: cat, category: cat, budgeted: 0, actual: 0 }] });
  const removeBudgetRow = (id) => onChange({ ...data, variableExpensesBudget: data.variableExpensesBudget.filter(i => i.id !== id) });

  const addTx = () => {
    if (!newTx.amount) return;
    const tx = { id: genId(), date: newTx.date, amount: parseFloat(newTx.amount) || 0, category: newTx.category, notes: newTx.notes };
    onChange({ ...data, transactions: [...data.transactions, tx] });
    setNewTx({ date: new Date().toISOString().slice(0, 10), amount: "", category: "", notes: "" });
  };
  const removeTx = (id) => onChange({ ...data, transactions: data.transactions.filter(t => t.id !== id) });

  const totalBudget = data.variableExpensesBudget.reduce((s, i) => s + (i.budgeted || 0), 0);
  const totalActual = data.transactions.reduce((s, t) => s + (t.amount || 0), 0);

  // Compute actual per category
  const actualByCategory = {};
  data.transactions.forEach(t => { actualByCategory[t.category] = (actualByCategory[t.category] || 0) + t.amount; });

  const [showAddCat, setShowAddCat] = useState(false);
  const [addCat, setAddCat] = useState("");

  return (
    <div className="space-y-6">
      {/* Budget par catégorie */}
      <div>
        <SectionTitle icon="📊">Budget dépenses variables</SectionTitle>
        <div className="overflow-x-auto">
          <div className="min-w-[420px]">
            <div className="grid grid-cols-[1fr,90px,90px,40px] gap-2 text-xs text-amber-500/60 uppercase tracking-wider mb-2 px-1">
              <span>Catégorie</span><span className="text-right">Budget</span><span className="text-right">Réel</span><span />
            </div>
            {data.variableExpensesBudget.map(row => (
              <div key={row.id} className="grid grid-cols-[1fr,90px,90px,40px] gap-2 items-center bg-gray-800/30 rounded-lg p-2 mb-1.5 border border-gray-700/20">
                <span className="text-sm text-amber-50">{row.label}</span>
                <CurrencyInput value={row.budgeted} onChange={v => updateBudget(row.id, "budgeted", v)} />
                <span className={`text-right text-sm ${(actualByCategory[row.category] || 0) > row.budgeted && row.budgeted > 0 ? "text-red-400" : "text-gray-400"}`}>
                  {fmt(actualByCategory[row.category] || 0)}
                </span>
                <button onClick={() => removeBudgetRow(row.id)} className="text-gray-600 hover:text-red-400 text-lg">×</button>
              </div>
            ))}
            <div className="grid grid-cols-[1fr,90px,90px,40px] gap-2 mt-2 px-2 pt-2 border-t border-amber-500/20">
              <span className="text-sm font-semibold text-amber-400">TOTAL</span>
              <span className="text-right text-sm text-amber-300">{fmt(totalBudget)}</span>
              <span className="text-right text-sm text-amber-300">{fmt(totalActual)}</span>
            </div>
          </div>
        </div>
        <div className="mt-2">
          {!showAddCat ? (
            <button onClick={() => setShowAddCat(true)} className="text-xs text-amber-500 hover:text-amber-300">+ Ajouter une catégorie</button>
          ) : (
            <div className="flex gap-2 items-center">
              <input value={addCat} onChange={e => setAddCat(e.target.value)} placeholder="Nom catégorie" className="bg-gray-900 text-amber-50 rounded px-2 py-1 text-sm border border-gray-700 outline-none focus:border-amber-500" />
              <button onClick={() => { if (addCat) { addBudgetRow(addCat); setAddCat(""); setShowAddCat(false); }}} className="bg-amber-500 text-gray-950 px-3 py-1 rounded text-xs font-bold">OK</button>
              <button onClick={() => setShowAddCat(false)} className="text-gray-500 text-xs">Annuler</button>
            </div>
          )}
        </div>
      </div>

      {/* Journal des transactions */}
      <div>
        <SectionTitle icon="📝">Journal des dépenses</SectionTitle>
        {/* Saisie rapide */}
        <div className="bg-gray-800/50 rounded-xl p-3 border border-amber-500/20 mb-4">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <input type="date" value={newTx.date} onChange={e => setNewTx({ ...newTx, date: e.target.value })}
              className="bg-gray-900 text-amber-50 rounded px-2 py-1.5 text-sm border border-gray-700 outline-none focus:border-amber-500" />
            <input type="number" inputMode="decimal" value={newTx.amount} onChange={e => setNewTx({ ...newTx, amount: e.target.value })} placeholder="Montant €"
              className="bg-gray-900 text-amber-50 rounded px-2 py-1.5 text-sm border border-gray-700 outline-none focus:border-amber-500" />
            <select value={newTx.category} onChange={e => setNewTx({ ...newTx, category: e.target.value })}
              className="bg-gray-900 text-amber-50 rounded px-2 py-1.5 text-sm border border-gray-700 outline-none focus:border-amber-500">
              <option value="">Catégorie…</option>
              {categories.variable.map(c => <option key={c} value={c}>{c}</option>)}
            </select>
            <input value={newTx.notes} onChange={e => setNewTx({ ...newTx, notes: e.target.value })} placeholder="Notes"
              className="bg-gray-900 text-amber-50 rounded px-2 py-1.5 text-sm border border-gray-700 outline-none focus:border-amber-500" />
          </div>
          <button onClick={addTx} className="mt-2 w-full bg-amber-500 text-gray-950 py-2 rounded-lg text-sm font-bold hover:bg-amber-400 transition-colors">
            + Ajouter la dépense
          </button>
        </div>

        {/* Liste */}
        {data.transactions.length === 0 ? (
          <div className="text-center text-gray-600 py-8 text-sm">Aucune dépense enregistrée</div>
        ) : (
          <div className="space-y-1.5 max-h-[400px] overflow-y-auto">
            {[...data.transactions].sort((a, b) => b.date.localeCompare(a.date)).map(tx => (
              <div key={tx.id} className="flex items-center gap-3 bg-gray-800/30 rounded-lg p-2.5 border border-gray-700/20">
                <div className="text-xs text-gray-500 w-20">{new Date(tx.date).toLocaleDateString("fr-FR", { day: "numeric", month: "short" })}</div>
                <div className="flex-1 min-w-0">
                  <div className="text-sm text-amber-50 truncate">{tx.category || "Sans catégorie"}</div>
                  {tx.notes && <div className="text-xs text-gray-500 truncate">{tx.notes}</div>}
                </div>
                <div className="text-sm font-medium text-red-400 whitespace-nowrap">-{fmtDec(tx.amount)}</div>
                <button onClick={() => removeTx(tx.id)} className="text-gray-600 hover:text-red-400">×</button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

// ─── Savings Section ──────────────────────────────────────────────────────────
const SavingsSection = ({ data, onChange, categories }) => {
  const addRow = () => onChange({ ...data, savings: [...data.savings, { id: genId(), label: "", budgeted: 0, actual: 0 }] });
  const update = (id, field, val) => onChange({ ...data, savings: data.savings.map(i => i.id === id ? { ...i, [field]: val } : i) });
  const remove = (id) => onChange({ ...data, savings: data.savings.filter(i => i.id !== id) });
  const total = (f) => data.savings.reduce((s, i) => s + (i[f] || 0), 0);

  return (
    <div className="space-y-4">
      <SectionTitle icon="🏦">Épargnes</SectionTitle>
      <div className="overflow-x-auto">
        <div className="min-w-[400px]">
          <div className="grid grid-cols-[1fr,100px,100px,40px] gap-2 text-xs text-amber-500/60 uppercase tracking-wider mb-2 px-1">
            <span>Objectif</span><span className="text-right">Budget</span><span className="text-right">Réel</span><span />
          </div>
          {data.savings.map(row => (
            <div key={row.id} className="grid grid-cols-[1fr,100px,100px,40px] gap-2 items-center bg-gray-800/30 rounded-lg p-2 mb-1.5 border border-gray-700/20">
              <input value={row.label} onChange={e => update(row.id, "label", e.target.value)} className="bg-transparent text-amber-50 outline-none text-sm" placeholder="Libellé" />
              <CurrencyInput value={row.budgeted} onChange={v => update(row.id, "budgeted", v)} />
              <CurrencyInput value={row.actual} onChange={v => update(row.id, "actual", v)} />
              <button onClick={() => remove(row.id)} className="text-gray-600 hover:text-red-400 text-lg">×</button>
            </div>
          ))}
          <div className="grid grid-cols-[1fr,100px,100px,40px] gap-2 mt-2 px-2 pt-2 border-t border-amber-500/20">
            <span className="text-sm font-semibold text-amber-400">TOTAL</span>
            <span className="text-right text-sm text-amber-300">{fmt(total("budgeted"))}</span>
            <span className="text-right text-sm text-amber-300">{fmt(total("actual"))}</span>
          </div>
        </div>
      </div>
      <button onClick={addRow} className="text-xs text-amber-500 hover:text-amber-300">+ Ajouter</button>
    </div>
  );
};

// ─── Debts Section ────────────────────────────────────────────────────────────
const DebtsSection = ({ data, onChange }) => {
  const addRow = () => onChange({ ...data, debts: [...data.debts, { id: genId(), label: "", budgeted: 0, actual: 0 }] });
  const update = (id, field, val) => onChange({ ...data, debts: data.debts.map(i => i.id === id ? { ...i, [field]: val } : i) });
  const remove = (id) => onChange({ ...data, debts: data.debts.filter(i => i.id !== id) });
  const total = (f) => data.debts.reduce((s, i) => s + (i[f] || 0), 0);

  return (
    <div className="space-y-4">
      <SectionTitle icon="💳">Dettes</SectionTitle>
      <div className="overflow-x-auto">
        <div className="min-w-[400px]">
          <div className="grid grid-cols-[1fr,100px,100px,40px] gap-2 text-xs text-amber-500/60 uppercase tracking-wider mb-2 px-1">
            <span>Dette</span><span className="text-right">Budget</span><span className="text-right">Réel</span><span />
          </div>
          {data.debts.map(row => (
            <div key={row.id} className="grid grid-cols-[1fr,100px,100px,40px] gap-2 items-center bg-gray-800/30 rounded-lg p-2 mb-1.5 border border-gray-700/20">
              <input value={row.label} onChange={e => update(row.id, "label", e.target.value)} className="bg-transparent text-amber-50 outline-none text-sm" placeholder="Libellé" />
              <CurrencyInput value={row.budgeted} onChange={v => update(row.id, "budgeted", v)} />
              <CurrencyInput value={row.actual} onChange={v => update(row.id, "actual", v)} />
              <button onClick={() => remove(row.id)} className="text-gray-600 hover:text-red-400 text-lg">×</button>
            </div>
          ))}
          <div className="grid grid-cols-[1fr,100px,100px,40px] gap-2 mt-2 px-2 pt-2 border-t border-amber-500/20">
            <span className="text-sm font-semibold text-amber-400">TOTAL</span>
            <span className="text-right text-sm text-amber-300">{fmt(total("budgeted"))}</span>
            <span className="text-right text-sm text-amber-300">{fmt(total("actual"))}</span>
          </div>
        </div>
      </div>
      <button onClick={addRow} className="text-xs text-amber-500 hover:text-amber-300">+ Ajouter</button>
    </div>
  );
};

// ─── Patrimoine NET ───────────────────────────────────────────────────────────
const PatrimoineSection = ({ patrimoine, onChangePatrimoine }) => {
  const p = patrimoine;
  const updateActif = (name, mIdx, val) => {
    const next = { ...p, actifs: { ...p.actifs, [name]: [...p.actifs[name]] } };
    next.actifs[name][mIdx] = parseFloat(val) || 0;
    onChangePatrimoine(next);
  };
  const updatePassif = (name, mIdx, val) => {
    const next = { ...p, passifs: { ...p.passifs, [name]: [...p.passifs[name]] } };
    next.passifs[name][mIdx] = parseFloat(val) || 0;
    onChangePatrimoine(next);
  };
  const addActif = (name) => {
    if (!name || p.actifs[name]) return;
    onChangePatrimoine({ ...p, actifs: { ...p.actifs, [name]: Array(12).fill(0) } });
  };
  const addPassif = (name) => {
    if (!name || p.passifs[name]) return;
    onChangePatrimoine({ ...p, passifs: { ...p.passifs, [name]: Array(12).fill(0) } });
  };
  const removeActif = (name) => {
    const a = { ...p.actifs }; delete a[name];
    onChangePatrimoine({ ...p, actifs: a });
  };
  const removePassif = (name) => {
    const a = { ...p.passifs }; delete a[name];
    onChangePatrimoine({ ...p, passifs: a });
  };

  const totalActifs = Array(12).fill(0).map((_, i) => Object.values(p.actifs).reduce((s, arr) => s + (arr[i] || 0), 0));
  const totalPassifs = Array(12).fill(0).map((_, i) => Object.values(p.passifs).reduce((s, arr) => s + (arr[i] || 0), 0));
  const netWorth = totalActifs.map((a, i) => a - totalPassifs[i]);
  const currentNet = netWorth[new Date().getMonth()] || netWorth.findLast(v => v !== 0) || 0;
  const pctObj = p.objective > 0 ? Math.min(100, (currentNet / p.objective) * 100) : 0;

  const [newActif, setNewActif] = useState("");
  const [newPassif, setNewPassif] = useState("");

  const MONTHS_SHORT = ["Jan","Fév","Mar","Avr","Mai","Jun","Jul","Aoû","Sep","Oct","Nov","Déc"];

  return (
    <div className="space-y-6">
      <SectionTitle icon="📈">Patrimoine NET — {p.year}</SectionTitle>

      {/* Objectif */}
      <div className="bg-gray-800/40 rounded-xl p-4 border border-gray-700/30">
        <div className="flex items-center justify-between mb-2">
          <span className="text-xs text-amber-500/70 uppercase tracking-wider">Objectif</span>
          <CurrencyInput value={p.objective} onChange={v => onChangePatrimoine({ ...p, objective: v })} className="w-32 text-lg" />
        </div>
        <div className="flex items-center gap-2">
          <div className="flex-1 h-3 bg-gray-700 rounded-full overflow-hidden">
            <div className="h-full bg-gradient-to-r from-emerald-500 to-amber-400 rounded-full transition-all duration-700" style={{ width: `${pctObj}%` }} />
          </div>
          <span className="text-sm text-amber-300 font-bold">{fmt(currentNet)}</span>
        </div>
      </div>

      {/* Graphe mini actifs vs passifs */}
      <div className="bg-gray-800/40 rounded-xl p-4 border border-gray-700/30 overflow-x-auto">
        <div className="text-xs text-amber-500/60 uppercase tracking-wider mb-3">Actifs vs Passifs</div>
        <div className="flex items-end gap-1 h-32 min-w-[360px]">
          {MONTHS_SHORT.map((m, i) => {
            const maxVal = Math.max(...totalActifs, ...totalPassifs, 1);
            const aH = (totalActifs[i] / maxVal) * 100;
            const pH = (totalPassifs[i] / maxVal) * 100;
            return (
              <div key={m} className="flex-1 flex flex-col items-center gap-0.5">
                <div className="w-full flex gap-0.5 items-end" style={{ height: "100px" }}>
                  <div className="flex-1 bg-emerald-500/60 rounded-t" style={{ height: `${aH}%` }} />
                  <div className="flex-1 bg-red-400/60 rounded-t" style={{ height: `${pH}%` }} />
                </div>
                <span className="text-[9px] text-gray-500">{m}</span>
              </div>
            );
          })}
        </div>
        <div className="flex gap-4 mt-2 text-[10px]">
          <span className="flex items-center gap-1"><span className="w-2 h-2 rounded bg-emerald-500/60" />Actifs</span>
          <span className="flex items-center gap-1"><span className="w-2 h-2 rounded bg-red-400/60" />Passifs</span>
        </div>
      </div>

      {/* Actifs */}
      <div>
        <h3 className="text-xs text-emerald-400 uppercase tracking-wider mb-2 font-semibold">Actifs</h3>
        <div className="overflow-x-auto">
          <div className="min-w-[700px]">
            <div className="grid grid-cols-[140px,repeat(12,1fr),32px] gap-1 text-[10px] text-amber-500/50 mb-1">
              <span />
              {MONTHS_SHORT.map(m => <span key={m} className="text-center">{m}</span>)}
              <span />
            </div>
            {Object.entries(p.actifs).map(([name, vals]) => (
              <div key={name} className="grid grid-cols-[140px,repeat(12,1fr),32px] gap-1 items-center mb-1">
                <span className="text-xs text-amber-50 truncate">{name}</span>
                {vals.map((v, i) => (
                  <input key={i} type="number" value={v || ""} onChange={e => updateActif(name, i, e.target.value)}
                    className="bg-gray-800/50 text-amber-50 text-[11px] text-center rounded px-0.5 py-1 border border-gray-700/30 outline-none focus:border-emerald-500 w-full" />
                ))}
                <button onClick={() => removeActif(name)} className="text-gray-600 hover:text-red-400 text-sm">×</button>
              </div>
            ))}
          </div>
        </div>
        <div className="flex gap-2 mt-2">
          <input value={newActif} onChange={e => setNewActif(e.target.value)} placeholder="Nouvel actif" className="bg-gray-900 text-amber-50 rounded px-2 py-1 text-xs border border-gray-700 outline-none focus:border-emerald-500" />
          <button onClick={() => { addActif(newActif); setNewActif(""); }} className="bg-emerald-600 text-white px-2 py-1 rounded text-xs hover:bg-emerald-500">+</button>
        </div>
      </div>

      {/* Passifs */}
      <div>
        <h3 className="text-xs text-red-400 uppercase tracking-wider mb-2 font-semibold">Passifs</h3>
        <div className="overflow-x-auto">
          <div className="min-w-[700px]">
            <div className="grid grid-cols-[140px,repeat(12,1fr),32px] gap-1 text-[10px] text-amber-500/50 mb-1">
              <span />
              {MONTHS_SHORT.map(m => <span key={m} className="text-center">{m}</span>)}
              <span />
            </div>
            {Object.entries(p.passifs).map(([name, vals]) => (
              <div key={name} className="grid grid-cols-[140px,repeat(12,1fr),32px] gap-1 items-center mb-1">
                <span className="text-xs text-amber-50 truncate">{name}</span>
                {vals.map((v, i) => (
                  <input key={i} type="number" value={v || ""} onChange={e => updatePassif(name, i, e.target.value)}
                    className="bg-gray-800/50 text-amber-50 text-[11px] text-center rounded px-0.5 py-1 border border-gray-700/30 outline-none focus:border-red-500 w-full" />
                ))}
                <button onClick={() => removePassif(name)} className="text-gray-600 hover:text-red-400 text-sm">×</button>
              </div>
            ))}
          </div>
        </div>
        <div className="flex gap-2 mt-2">
          <input value={newPassif} onChange={e => setNewPassif(e.target.value)} placeholder="Nouveau passif" className="bg-gray-900 text-amber-50 rounded px-2 py-1 text-xs border border-gray-700 outline-none focus:border-red-500" />
          <button onClick={() => { addPassif(newPassif); setNewPassif(""); }} className="bg-red-600 text-white px-2 py-1 rounded text-xs hover:bg-red-500">+</button>
        </div>
      </div>

      {/* Net worth row */}
      <div className="bg-gray-800/40 rounded-xl p-3 border border-amber-500/20 overflow-x-auto">
        <div className="text-xs text-amber-400 uppercase tracking-wider mb-2 font-semibold">Actif NET</div>
        <div className="grid grid-cols-12 gap-1 min-w-[600px]">
          {MONTHS_SHORT.map((m, i) => (
            <div key={m} className="text-center">
              <div className="text-[9px] text-gray-500 mb-0.5">{m}</div>
              <div className={`text-xs font-bold ${netWorth[i] >= 0 ? "text-emerald-400" : "text-red-400"}`}>{fmt(netWorth[i])}</div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};

// ─── Settings ─────────────────────────────────────────────────────────────────
const SettingsSection = ({ categories, onChangeCategories, gdriveStatus, onGdriveSync, clientId, onClientIdChange }) => {
  const [newCats, setNewCats] = useState({ fixed: "", variable: "", savings: "", debts: "" });

  const addCat = (type) => {
    if (!newCats[type]) return;
    onChangeCategories({ ...categories, [type]: [...categories[type], newCats[type]] });
    setNewCats({ ...newCats, [type]: "" });
  };
  const removeCat = (type, cat) => onChangeCategories({ ...categories, [type]: categories[type].filter(c => c !== cat) });

  const catSections = [
    { key: "fixed", label: "Dépenses fixes", icon: "📋" },
    { key: "variable", label: "Dépenses variables", icon: "📊" },
    { key: "savings", label: "Épargnes", icon: "🏦" },
    { key: "debts", label: "Dettes", icon: "💳" },
  ];

  return (
    <div className="space-y-6">
      <SectionTitle icon="⚙️">Paramètres</SectionTitle>

      {/* Google Drive */}
      <div className="bg-gray-800/40 rounded-xl p-4 border border-gray-700/30 space-y-3">
        <h3 className="text-sm text-amber-400 font-semibold">Google Drive Sync</h3>
        <div>
          <label className="text-xs text-gray-400 block mb-1">Client ID OAuth 2.0</label>
          <input value={clientId} onChange={e => onClientIdChange(e.target.value)} placeholder="xxxxxx.apps.googleusercontent.com"
            className="w-full bg-gray-900 text-amber-50 rounded px-3 py-2 text-sm border border-gray-700 outline-none focus:border-amber-500" />
        </div>
        <div className="flex items-center gap-3">
          <button onClick={onGdriveSync}
            className="bg-amber-500 text-gray-950 px-4 py-2 rounded-lg text-sm font-bold hover:bg-amber-400 transition-colors">
            🔄 Synchroniser
          </button>
          <span className={`text-xs ${gdriveStatus === "ok" ? "text-emerald-400" : gdriveStatus === "error" ? "text-red-400" : "text-gray-500"}`}>
            {gdriveStatus === "ok" ? "✓ Synchronisé" : gdriveStatus === "error" ? "✗ Erreur" : gdriveStatus === "syncing" ? "⟳ En cours…" : "Non connecté"}
          </span>
        </div>
      </div>

      {/* Catégories */}
      {catSections.map(({ key, label, icon }) => (
        <div key={key} className="bg-gray-800/40 rounded-xl p-4 border border-gray-700/30">
          <h3 className="text-sm text-amber-400 font-semibold mb-2">{icon} {label}</h3>
          <div className="flex flex-wrap gap-1.5 mb-2">
            {categories[key].map(c => (
              <span key={c} className="flex items-center gap-1 bg-gray-700/50 text-amber-50 text-xs px-2 py-1 rounded-full">
                {c}
                <button onClick={() => removeCat(key, c)} className="text-gray-500 hover:text-red-400 ml-0.5">×</button>
              </span>
            ))}
          </div>
          <div className="flex gap-2">
            <input value={newCats[key]} onChange={e => setNewCats({ ...newCats, [key]: e.target.value })} placeholder="Nouvelle catégorie"
              onKeyDown={e => e.key === "Enter" && addCat(key)}
              className="flex-1 bg-gray-900 text-amber-50 rounded px-2 py-1 text-xs border border-gray-700 outline-none focus:border-amber-500" />
            <button onClick={() => addCat(key)} className="bg-amber-500/20 text-amber-400 px-2 py-1 rounded text-xs hover:bg-amber-500/30">+</button>
          </div>
        </div>
      ))}
    </div>
  );
};

// ─── Main App ─────────────────────────────────────────────────────────────────
export default function BudgetApp() {
  const now = new Date();
  const currentYM = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;

  const [activeMonth, setActiveMonth] = useState(currentYM);
  const [months, setMonths] = useState({ [currentYM]: createEmptyMonth(currentYM) });
  const [patrimoine, setPatrimoine] = useState(createEmptyPatrimoine(now.getFullYear()));
  const [categories, setCategories] = useState({ ...DEFAULT_CATEGORIES });
  const [tab, setTab] = useState("dashboard");
  const [gdriveStatus, setGdriveStatus] = useState("idle");
  const [clientId, setClientId] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [showMonthPicker, setShowMonthPicker] = useState(false);

  const data = months[activeMonth] || createEmptyMonth(activeMonth);

  // Load from IndexedDB on mount
  useEffect(() => {
    (async () => {
      try {
        const allMonths = await dbGetAll("months");
        if (allMonths.length > 0) {
          const map = {};
          allMonths.forEach(m => map[m.id] = m);
          setMonths(prev => ({ ...prev, ...map }));
        }
        const pat = await dbGet("patrimoine", now.getFullYear());
        if (pat) setPatrimoine(pat);
        const settings = await dbGet("settings", "categories");
        if (settings) setCategories(settings.value);
        const gd = await dbGet("settings", "clientId");
        if (gd) setClientId(gd.value);
      } catch (e) { console.warn("IndexedDB load failed:", e); }
      setLoaded(true);
    })();
  }, []);

  // Save to IndexedDB on changes
  useEffect(() => {
    if (!loaded) return;
    dbPut("months", data).catch(console.warn);
  }, [data, loaded]);

  useEffect(() => {
    if (!loaded) return;
    dbPut("patrimoine", patrimoine).catch(console.warn);
  }, [patrimoine, loaded]);

  useEffect(() => {
    if (!loaded) return;
    dbPut("settings", { key: "categories", value: categories }).catch(console.warn);
  }, [categories, loaded]);

  useEffect(() => {
    if (!loaded) return;
    if (clientId) dbPut("settings", { key: "clientId", value: clientId }).catch(console.warn);
  }, [clientId, loaded]);

  const updateData = useCallback((newData) => {
    setMonths(prev => ({ ...prev, [activeMonth]: newData }));
  }, [activeMonth]);

  const switchMonth = (ym) => {
    if (!months[ym]) {
      setMonths(prev => ({ ...prev, [ym]: createEmptyMonth(ym) }));
    }
    setActiveMonth(ym);
    setShowMonthPicker(false);
  };

  // Google Drive Sync
  const handleGdriveSync = async () => {
    if (!clientId) return;
    setGdriveStatus("syncing");
    try {
      // Build export data
      const exportData = { months, patrimoine, categories, exportedAt: new Date().toISOString() };
      const blob = new Blob([JSON.stringify(exportData, null, 2)], { type: "application/json" });

      // Initialize Google Identity Services
      if (!window.google?.accounts?.oauth2) {
        setGdriveStatus("error");
        return;
      }

      const tokenClient = window.google.accounts.oauth2.initTokenClient({
        client_id: clientId,
        scope: SCOPES,
        callback: async (tokenResponse) => {
          if (tokenResponse.error) { setGdriveStatus("error"); return; }
          const accessToken = tokenResponse.access_token;
          try {
            // Search for existing file
            const searchRes = await fetch(`https://www.googleapis.com/drive/v3/files?q=name='${GDRIVE_FILE_NAME}'&spaces=drive`, {
              headers: { Authorization: `Bearer ${accessToken}` }
            });
            const searchData = await searchRes.json();
            const existingFile = searchData.files?.[0];

            if (existingFile) {
              // Update existing
              await fetch(`https://www.googleapis.com/upload/drive/v3/files/${existingFile.id}?uploadType=media`, {
                method: "PATCH",
                headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
                body: blob
              });
            } else {
              // Create new
              const metadata = { name: GDRIVE_FILE_NAME, mimeType: "application/json" };
              const form = new FormData();
              form.append("metadata", new Blob([JSON.stringify(metadata)], { type: "application/json" }));
              form.append("file", blob);
              await fetch("https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart", {
                method: "POST",
                headers: { Authorization: `Bearer ${accessToken}` },
                body: form
              });
            }
            setGdriveStatus("ok");
            setTimeout(() => setGdriveStatus("idle"), 3000);
          } catch { setGdriveStatus("error"); }
        }
      });
      tokenClient.requestAccessToken();
    } catch {
      setGdriveStatus("error");
    }
  };

  // Import from Google Drive
  const handleGdriveImport = async () => {
    if (!clientId) return;
    setGdriveStatus("syncing");
    try {
      if (!window.google?.accounts?.oauth2) { setGdriveStatus("error"); return; }
      const tokenClient = window.google.accounts.oauth2.initTokenClient({
        client_id: clientId,
        scope: SCOPES,
        callback: async (tokenResponse) => {
          if (tokenResponse.error) { setGdriveStatus("error"); return; }
          const accessToken = tokenResponse.access_token;
          try {
            const searchRes = await fetch(`https://www.googleapis.com/drive/v3/files?q=name='${GDRIVE_FILE_NAME}'&spaces=drive`, {
              headers: { Authorization: `Bearer ${accessToken}` }
            });
            const searchData = await searchRes.json();
            const file = searchData.files?.[0];
            if (!file) { setGdriveStatus("idle"); return; }
            const contentRes = await fetch(`https://www.googleapis.com/drive/v3/files/${file.id}?alt=media`, {
              headers: { Authorization: `Bearer ${accessToken}` }
            });
            const imported = await contentRes.json();
            if (imported.months) setMonths(imported.months);
            if (imported.patrimoine) setPatrimoine(imported.patrimoine);
            if (imported.categories) setCategories(imported.categories);
            // Save all to IndexedDB
            Object.values(imported.months || {}).forEach(m => dbPut("months", m).catch(console.warn));
            if (imported.patrimoine) dbPut("patrimoine", imported.patrimoine).catch(console.warn);
            if (imported.categories) dbPut("settings", { key: "categories", value: imported.categories }).catch(console.warn);
            setGdriveStatus("ok");
            setTimeout(() => setGdriveStatus("idle"), 3000);
          } catch { setGdriveStatus("error"); }
        }
      });
      tokenClient.requestAccessToken();
    } catch { setGdriveStatus("error"); }
  };

  // Generate month options
  const monthOptions = useMemo(() => {
    const opts = [];
    for (let y = now.getFullYear() - 1; y <= now.getFullYear() + 1; y++) {
      for (let m = 1; m <= 12; m++) {
        opts.push(`${y}-${String(m).padStart(2, "0")}`);
      }
    }
    return opts;
  }, []);

  const activeMonthLabel = (() => {
    const [y, m] = activeMonth.split("-").map(Number);
    return `${MONTHS_FR[m - 1]} ${y}`;
  })();

  const tabs = [
    { id: "dashboard", icon: "◎", label: "Dashboard" },
    { id: "income", icon: "💰", label: "Revenus" },
    { id: "fixed", icon: "📋", label: "Fixes" },
    { id: "variable", icon: "📊", label: "Variables" },
    { id: "savings", icon: "🏦", label: "Épargne" },
    { id: "debts", icon: "💳", label: "Dettes" },
    { id: "patrimoine", icon: "📈", label: "Patrimoine" },
    { id: "settings", icon: "⚙️", label: "Réglages" },
  ];

  return (
    <div className="min-h-screen bg-gray-950 text-amber-50" style={{ fontFamily: "'DM Sans', system-ui, sans-serif" }}>
      <link href="https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;600;700&family=Playfair+Display:wght@700&display=swap" rel="stylesheet" />

      {/* Header */}
      <header className="sticky top-0 z-50 bg-gray-950/90 backdrop-blur-xl border-b border-amber-500/10">
        <div className="max-w-3xl mx-auto px-4 py-3 flex items-center justify-between">
          <div>
            <h1 className="text-lg font-bold text-amber-400" style={{ fontFamily: "'Playfair Display', serif" }}>Budget Planner</h1>
          </div>
          {/* Month selector */}
          <div className="relative">
            <button onClick={() => setShowMonthPicker(!showMonthPicker)}
              className="flex items-center gap-2 bg-gray-800/60 border border-amber-500/20 rounded-lg px-3 py-1.5 text-sm hover:border-amber-500/40 transition-colors">
              <span className="text-amber-300 font-medium">{activeMonthLabel}</span>
              <svg className="w-3 h-3 text-amber-500" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" /></svg>
            </button>
            {showMonthPicker && (
              <>
                <div className="fixed inset-0 z-40" onClick={() => setShowMonthPicker(false)} />
                <div className="absolute right-0 top-full mt-1 z-50 bg-gray-900 border border-gray-700 rounded-xl shadow-2xl p-2 max-h-64 overflow-y-auto w-48">
                  {monthOptions.map(ym => {
                    const [y, m] = ym.split("-").map(Number);
                    const hasData = !!months[ym];
                    return (
                      <button key={ym} onClick={() => switchMonth(ym)}
                        className={`w-full text-left px-3 py-1.5 rounded text-sm transition-colors ${ym === activeMonth ? "bg-amber-500/20 text-amber-300" : "text-gray-400 hover:text-amber-50 hover:bg-gray-800"}`}>
                        {MONTHS_FR[m - 1]} {y} {hasData && <span className="text-amber-500 ml-1">●</span>}
                      </button>
                    );
                  })}
                </div>
              </>
            )}
          </div>
        </div>
      </header>

      {/* Tab navigation */}
      <nav className="sticky top-[57px] z-40 bg-gray-950/90 backdrop-blur-xl border-b border-gray-800/50 overflow-x-auto scrollbar-hide">
        <div className="max-w-3xl mx-auto px-2 py-1.5 flex gap-0.5">
          {tabs.map(t => (
            <TabButton key={t.id} active={tab === t.id} onClick={() => setTab(t.id)} icon={t.icon}>{t.label}</TabButton>
          ))}
        </div>
      </nav>

      {/* Content */}
      <main className="max-w-3xl mx-auto px-4 py-6 pb-24">
        {tab === "dashboard" && <Dashboard data={data} onChange={updateData} />}
        {tab === "income" && <IncomeSection data={data} onChange={updateData} />}
        {tab === "fixed" && <FixedExpenses data={data} onChange={updateData} categories={categories} />}
        {tab === "variable" && <VariableExpenses data={data} onChange={updateData} categories={categories} />}
        {tab === "savings" && <SavingsSection data={data} onChange={updateData} categories={categories} />}
        {tab === "debts" && <DebtsSection data={data} onChange={updateData} />}
        {tab === "patrimoine" && <PatrimoineSection patrimoine={patrimoine} onChangePatrimoine={setPatrimoine} />}
        {tab === "settings" && (
          <SettingsSection
            categories={categories} onChangeCategories={setCategories}
            gdriveStatus={gdriveStatus} onGdriveSync={handleGdriveSync}
            clientId={clientId} onClientIdChange={setClientId}
          />
        )}
      </main>

      {/* Offline indicator */}
      <div className="fixed bottom-4 left-4 z-50">
        <div className="flex items-center gap-1.5 bg-gray-800/80 backdrop-blur text-xs text-gray-500 px-2.5 py-1.5 rounded-full border border-gray-700/30">
          <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
          Offline ready
        </div>
      </div>
    </div>
  );
}

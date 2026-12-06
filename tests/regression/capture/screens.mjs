#!/usr/bin/env node
// Screen capture harness for UI redesign reviews (local dev only).
//
//   node tests/regression/capture/screens.mjs <outDir>
//   BASE_URL=http://127.0.0.1:5173 SETUP_TOKEN=... node tests/regression/capture/screens.mjs docs/design/screenshots/after
//
// 1. Seeds demo data idempotently (setup → login → project → token → sync import → human cases →
//    users). Every step is skipped when its data already exists, so re-running against the same
//    dev D1 (e.g. after the redesign) reuses the same data.
// 2. Captures full-page screenshots of every implemented screen (docs/screens.md) at three
//    viewports into <outDir>/<viewport>/<NN-screen>.png.
// 3. Records horizontal overflow per screen/viewport into <outDir>/report.json.
//
// Selectors are data-testid / URLs only (the regression contract), never CSS classes.
import fs from 'node:fs';
import path from 'node:path';
import { chromium, request as pwRequest } from 'playwright';

const BASE_URL = (process.env.BASE_URL ?? 'http://127.0.0.1:5173').replace(/\/$/, '');
const SETUP_TOKEN = process.env.SETUP_TOKEN ?? 'dev-only-setup-token-not-for-production';
const OUT = path.resolve(process.argv[2] ?? 'screenshots');
const ONLY = process.env.ONLY ? new RegExp(process.env.ONLY) : null; // optional screen-name filter

const VIEWPORTS = [
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'tablet', width: 834, height: 1112 },
  { name: 'mobile', width: 390, height: 844 },
];

const SEED = {
  organization: 'Example Inc.',
  admin: { email: 'admin@example.com', password: 'Admin-password-123!', displayName: '管理者' },
  editor: { email: 'editor@example.com', password: 'Editor-password-123!', displayName: '山田 編集', role: 'editor' },
  viewer: { email: 'viewer@example.com', password: 'Viewer-password-123!', displayName: '佐藤 閲覧', role: 'viewer' },
  project: { name: 'payment-service', repo: 'https://github.com/example/payment-service' },
  seedTokenName: 'discovery-ci',
};

/** Click a submit control and wait for the resulting document navigation (303 redirect or 200 re-render). */
async function submit(page, locator) {
  await Promise.all([page.waitForResponse((r) => r.request().method() === 'POST', { timeout: 15000 }), locator.click()]);
  await page.waitForLoadState('load');
  await page.waitForTimeout(400); // let a client-side swap / redirect settle
}

const log = (...a) => console.log('[capture]', ...a);
const url = (p) => `${BASE_URL}${p}`;

// ---------------------------------------------------------------------------------------------
// Demo data
// ---------------------------------------------------------------------------------------------

const API_ORIGIN = 'discovery-api';
const E2E_ORIGIN = 'discovery-e2e';

/** [external_ref, category, title, given, when, then] */
const MACHINE_CASES = [
  [API_ORIGIN, 'PaymentApiTest#create_success', 'normal', '有効なカードで決済を作成すると 201 が返る', '有効な Visa カードが登録済み', 'POST /payments に amount=1000 を送る', '201 と payment_id が返る'],
  [API_ORIGIN, 'PaymentApiTest#create_zero_amount', 'boundary', '金額 0 円の決済は拒否される', '有効なカードが登録済み', 'POST /payments に amount=0 を送る', '422 VALIDATION_FAILED が返る'],
  [API_ORIGIN, 'PaymentApiTest#create_max_amount', 'boundary', '上限金額ちょうどの決済は成功する', '有効なカードが登録済み', 'POST /payments に amount=9999999 を送る', '201 が返る'],
  [API_ORIGIN, 'PaymentApiTest#create_over_max', 'boundary', '上限金額を 1 円超える決済は拒否される', '有効なカードが登録済み', 'POST /payments に amount=10000000 を送る', '422 が返り金額超過のエラー詳細が含まれる'],
  [API_ORIGIN, 'PaymentApiTest#create_expired_card', 'abnormal', '有効期限切れカードの決済は失敗する', '有効期限が 2020/01 のカードが登録済み', 'POST /payments を呼び出す', '402 CARD_EXPIRED が返る'],
  [API_ORIGIN, 'PaymentApiTest#create_insufficient_funds', 'abnormal', '残高不足のカードでは決済できない', '与信枠が 500 円のカードが登録済み', 'POST /payments に amount=1000 を送る', '402 INSUFFICIENT_FUNDS が返る'],
  [API_ORIGIN, 'PaymentApiTest#create_idempotent', 'normal', '同じ冪等キーの再送は同じ決済を返す', '冪等キー K1 で決済済み', 'POST /payments を同じ冪等キー K1 で再送する', '最初と同じ payment_id が返り二重課金されない'],
  [API_ORIGIN, 'PaymentApiTest#create_gateway_timeout', 'error_handling', '決済ゲートウェイのタイムアウト時は 503 を返す', 'ゲートウェイが 30 秒応答しない', 'POST /payments を呼び出す', '503 が返り retryable=true が含まれる'],
  [API_ORIGIN, 'PaymentApiTest#get_found', 'normal', '決済 ID で決済詳細を取得できる', '決済 P1 が作成済み', 'GET /payments/P1 を呼び出す', '200 と金額・状態が返る'],
  [API_ORIGIN, 'PaymentApiTest#get_not_found', 'abnormal', '存在しない決済 ID は 404 を返す', '決済 P999 は存在しない', 'GET /payments/P999 を呼び出す', '404 NOT_FOUND が返る'],
  [API_ORIGIN, 'PaymentApiTest#get_other_merchant', 'abnormal', '他加盟店の決済は参照できない', '加盟店 B の決済 P2 が存在する', '加盟店 A のトークンで GET /payments/P2 を呼び出す', '404 が返り存在を漏らさない'],
  [API_ORIGIN, 'PaymentApiTest#list_paging', 'normal', '決済一覧はカーソルでページングできる', '決済が 120 件存在する', 'GET /payments?limit=50 を 3 回たどる', '120 件が重複なく返る'],
  [API_ORIGIN, 'RefundApiTest#full_refund', 'normal', '全額返金すると決済が refunded になる', '決済 P1 (1000 円) が captured', 'POST /payments/P1/refunds に amount=1000 を送る', '決済の状態が refunded になる'],
  [API_ORIGIN, 'RefundApiTest#partial_refund', 'normal', '一部返金ができる', '決済 P1 (1000 円) が captured', 'POST /payments/P1/refunds に amount=300 を送る', '残額 700 円で partially_refunded になる'],
  [API_ORIGIN, 'RefundApiTest#over_refund', 'boundary', '決済額を超える返金は拒否される', '決済 P1 (1000 円) が captured', 'POST /payments/P1/refunds に amount=1001 を送る', '422 が返る'],
  [API_ORIGIN, 'RefundApiTest#refund_db_down', 'error_handling', '返金中に DB が落ちても二重返金しない', '返金処理の途中で DB 接続が切れる', 'リトライで同じ返金要求を再送する', '返金は 1 回だけ記録される'],
  [API_ORIGIN, 'WebhookTest#signature_invalid', 'error_handling', '署名が不正な Webhook は破棄される', 'Webhook 署名鍵が設定済み', '不正な署名で POST /webhooks/gateway を受信する', '401 を返し状態を変更しない'],
  [API_ORIGIN, 'WebhookTest#captured_event', 'normal', 'captured イベントで決済が確定する', '決済 P1 が authorized', 'captured イベントを受信する', '決済の状態が captured になる'],
  [E2E_ORIGIN, 'checkout.spec.ts#confirm_screen', 'normal', '決済確認画面に金額と明細が表示される', 'カートに商品が 2 点ある', '画面: 決済確認 を開く', '合計金額と明細 2 行が表示される'],
  [E2E_ORIGIN, 'checkout.spec.ts#confirm_back', 'normal', '決済確認画面から戻るとカートが保持される', '決済確認画面を表示中', '戻るボタンを押す', 'カートの内容が保持されている'],
  [E2E_ORIGIN, 'checkout.spec.ts#double_submit', 'abnormal', '確定ボタンの二度押しで二重決済されない', '決済確認画面を表示中', '確定ボタンを素早く 2 回押す', '決済は 1 件だけ作成される'],
  [E2E_ORIGIN, 'checkout.spec.ts#long_name', 'boundary', '255 文字の商品名でもレイアウトが崩れない', '商品名が 255 文字の商品がカートにある', '画面: 決済確認 を開く', '商品名が折り返して表示される'],
  [E2E_ORIGIN, 'checkout.spec.ts#network_error', 'error_handling', '通信エラー時に再試行の案内が出る', 'ネットワークがオフライン', '確定ボタンを押す', 'エラーメッセージと再試行ボタンが表示される'],
  [E2E_ORIGIN, 'receipt.spec.ts#receipt_shown', 'normal', '決済完了後に領収書画面へ遷移する', '決済確認画面を表示中', '確定ボタンを押す', '画面: 領収書 に決済番号が表示される'],
  [E2E_ORIGIN, 'receipt.spec.ts#receipt_email', 'normal', '領収書メールの送信予約ができる', '領収書画面を表示中', 'メールで送るを押す', '送信予約完了のメッセージが出る'],
];

/** Machine cases that a human then edits (sets target) → human-owned, origin discovery. */
const HUMANIZE = {
  'PaymentApiTest#create_success': { target: 'POST /payments', approve: true },
  'PaymentApiTest#create_expired_card': { target: 'POST /payments' },
  'PaymentApiTest#get_found': { target: 'GET /payments/{id}', approve: true },
  'RefundApiTest#partial_refund': { target: 'POST /payments/{id}/refunds' },
  'checkout.spec.ts#confirm_screen': { target: '画面: 決済確認', approve: true },
};
/** After humanize, the next sync changes their fingerprint → drift. */
const DRIFT_REFS = ['PaymentApiTest#create_expired_card', 'checkout.spec.ts#confirm_screen'];
/** Missing from the next sync → stale. */
const STALE_REFS = ['PaymentApiTest#list_paging', 'receipt.spec.ts#receipt_email'];

const HUMAN_CASES = [
  {
    title: '3D セキュア認証が必要なカードは認証画面へリダイレクトされる', target: 'POST /payments', category: 'normal', status: 'approved',
    given: '3D セキュア必須のカードが登録済み', when: 'POST /payments を呼び出す', then: '302 と認証画面の URL が返る',
    parameters: [{ name: 'visa', inputs: { brand: 'visa' }, expected: 'redirect' }, { name: 'master', inputs: { brand: 'mastercard' }, expected: 'redirect' }],
    metadata: { tags: ['3ds', 'smoke'] },
  },
  {
    title: '通貨コードが不正な場合は 422 を返す', target: 'POST /payments', category: 'abnormal', status: 'approved',
    given: '有効なカードが登録済み', when: 'currency=XXX で POST /payments を送る', then: '422 と currency のエラー詳細が返る',
    metadata: { tags: ['validation'] },
  },
  {
    title: '決済詳細に返金履歴が含まれる', target: 'GET /payments/{id}', category: 'normal',
    given: '決済 P1 に返金が 2 件ある', when: 'GET /payments/P1 を呼び出す', then: 'refunds 配列に 2 件が新しい順で含まれる',
  },
  {
    title: '決済確認画面で利用規約に同意しないと確定できない', target: '画面: 決済確認', category: 'boundary',
    given: '決済確認画面を表示中', when: '同意チェックを外したまま確定を押す', then: '確定ボタンが無効のまま、同意を促す文言が表示される',
    metadata: { tags: ['ui'] },
  },
  {
    title: '旧決済 API (v0) の互換レスポンス', target: 'GET /v0/payments/{id}', category: 'normal', archive: true,
    given: 'v0 クライアントが接続している', when: 'GET /v0/payments/P1 を呼び出す', then: '旧形式のレスポンスが返る',
  },
];

// ---------------------------------------------------------------------------------------------
// HTTP helpers (cookie session from a browser context; Origin header satisfies ADR-0006)
// ---------------------------------------------------------------------------------------------

async function cookieApi(ctx) {
  const cookies = await ctx.cookies();
  const headers = { cookie: cookies.map((c) => `${c.name}=${c.value}`).join('; '), origin: BASE_URL };
  const call = async (method, p, data, extra = {}) => {
    const r = await ctx.request.fetch(url(p), { method, data, headers: { ...headers, ...extra }, failOnStatusCode: false });
    const body = await r.json().catch(() => null);
    return { status: r.status(), body, headers: r.headers() };
  };
  return {
    get: (p) => call('GET', p),
    post: (p, d, e) => call('POST', p, d, e),
    patch: (p, d, e) => call('PATCH', p, d, e),
    del: (p) => call('DELETE', p),
  };
}

function must(r, ok, what) {
  const oks = Array.isArray(ok) ? ok : [ok];
  if (!oks.includes(r.status)) throw new Error(`${what}: HTTP ${r.status} ${JSON.stringify(r.body)}`);
  return r.body;
}

async function listAll(api, p) {
  const items = [];
  let cursor = null;
  for (let i = 0; i < 50; i++) {
    const sep = p.includes('?') ? '&' : '?';
    const r = must(await api.get(`${p}${sep}limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`), 200, `GET ${p}`);
    items.push(...r.items);
    cursor = r.next_cursor;
    if (!cursor) break;
  }
  return items;
}

function observation(origin, ref, category, title, given, when, then, fp) {
  return {
    external_ref: ref,
    fingerprint: fp,
    category,
    confidence: 0.9,
    source_ref: { file: origin === API_ORIGIN ? `src/test/${ref.split('#')[0]}.java` : `e2e/${ref.split('#')[0]}`, line: 42 },
    observed: {
      title, given, when, then, parameters: [],
      source_ref: { file: origin === API_ORIGIN ? `src/test/${ref.split('#')[0]}.java` : `e2e/${ref.split('#')[0]}`, line: 42 },
      schema_version: '1.0',
    },
  };
}

async function runSync(sat, pid, origin, observations) {
  const s = await sat.post(`/api/v1/projects/${pid}/sync/start`, { data: { origin }, failOnStatusCode: false });
  if (s.status() !== 201) throw new Error(`sync/start ${s.status()} ${await s.text()}`);
  const token = (await s.json()).sync_token;
  const ch = await sat.post(`/api/v1/projects/${pid}/sync/${token}/chunk`, { data: { observations }, failOnStatusCode: false });
  if (ch.status() !== 200) throw new Error(`sync/chunk ${ch.status()} ${await ch.text()}`);
  for (let i = 0; i < 30; i++) {
    const c = await sat.post(`/api/v1/projects/${pid}/sync/${token}/commit`, { failOnStatusCode: false });
    if (c.status() === 200) return c.json();
    if (c.status() !== 202) throw new Error(`sync/commit ${c.status()} ${await c.text()}`);
  }
  throw new Error('commit did not converge');
}

// ---------------------------------------------------------------------------------------------
// Seeding (each step idempotent)
// ---------------------------------------------------------------------------------------------

async function isSetUp(browser) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto(url('/setup'));
  const setUp = !/\/setup$/.test(new URL(page.url()).pathname);
  await ctx.close();
  return setUp;
}

async function doSetup(browser) {
  log('setup: performing initial setup via /setup');
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto(url('/setup'));
  await page.getByTestId('setup-token').fill(SETUP_TOKEN);
  await page.getByTestId('setup-org-name').fill(SEED.organization);
  await page.getByTestId('setup-admin-email').fill(SEED.admin.email);
  await page.getByTestId('setup-admin-password').fill(SEED.admin.password);
  await page.getByTestId('setup-admin-password-confirm').fill(SEED.admin.password);
  await page.getByTestId('setup-admin-display-name').fill(SEED.admin.displayName);
  await page.getByTestId('setup-submit').click();
  await page.waitForURL(/\/login/);
  await ctx.close();
}

async function login(browser, who, viewport) {
  const ctx = await browser.newContext(viewport ? { viewport } : {});
  const page = await ctx.newPage();
  await page.goto(url('/login'));
  await page.getByTestId('login-email').fill(who.email);
  await page.getByTestId('login-password').fill(who.password);
  await page.getByTestId('login-submit').click();
  const ok = await page.waitForURL(/\/projects/, { timeout: 15000 }).then(() => true, () => false);
  if (!ok) {
    await ctx.close();
    throw new Error(`login failed for ${who.email} (at ${page.url()})`);
  }
  await page.close();
  return ctx;
}

async function seed(browser) {
  const record = { base_url: BASE_URL, note: 'Local dev demo credentials only. Never reuse elsewhere.', ...SEED, steps: [] };
  const step = (s) => { record.steps.push(s); log('seed:', s); };

  if (!(await isSetUp(browser))) { await doSetup(browser); step('setup done'); } else step('setup skipped (already set up)');

  const ctx = await login(browser, SEED.admin);
  const page = await ctx.newPage();
  await page.goto(url('/projects'));
  let api = await cookieApi(ctx);

  // project (UI)
  let project = (await listAll(api, '/api/v1/projects')).find((p) => p.name === SEED.project.name);
  if (!project) {
    await page.goto(url('/projects/new'));
    await page.getByTestId('project-name-input').fill(SEED.project.name);
    await page.getByTestId('project-repo-input').fill(SEED.project.repo);
    await page.getByTestId('project-create-submit').click();
    await page.waitForURL(/\/projects(\?|$)/);
    project = (await listAll(api, '/api/v1/projects')).find((p) => p.name === SEED.project.name);
    if (!project) throw new Error('project was not created');
    step(`project created ${project.id}`);
  } else step(`project exists ${project.id}`);
  const pid = project.id;
  record.project_id = pid;

  // users (UI)
  const users = await listAll(api, '/api/v1/users');
  for (const u of [SEED.editor, SEED.viewer]) {
    if (users.some((x) => x.email === u.email)) { step(`user exists ${u.email}`); continue; }
    await page.goto(url('/admin/users/new'));
    await page.getByTestId('user-email-input').fill(u.email);
    await page.getByTestId('user-display-name-input').fill(u.displayName);
    await page.getByTestId('user-role-select').selectOption(u.role);
    await page.getByTestId('user-password-input').fill(u.password);
    await page.getByTestId('user-dialog-submit-create').click();
    await page.waitForURL(/\/admin\/users(\?|$)/);
    step(`user created ${u.email}`);
  }

  // test cases
  const existing = await listAll(api, `/api/v1/projects/${pid}/testcases`);
  if (existing.length > 0) {
    step(`test cases exist (${existing.length}); import skipped`);
  } else {
    // token (UI) for the satellite
    await page.goto(url(`/projects/${pid}/tokens/new`));
    await page.getByTestId('token-issue-name-input').fill(SEED.seedTokenName);
    await page.getByTestId('token-issue-submit').click();
    const plaintext = (await page.getByTestId('token-result-plaintext').textContent()).trim();
    step('API token issued via UI');
    const sat = await pwRequest.newContext({ baseURL: BASE_URL, extraHTTPHeaders: { authorization: `Bearer ${plaintext}` } });

    const ids = {};
    for (const origin of [API_ORIGIN, E2E_ORIGIN]) {
      const obs = MACHINE_CASES.filter((m) => m[0] === origin).map((m) => observation(...m, 'fp-1'));
      const commit = await runSync(sat, pid, origin, obs);
      for (const m of commit.mappings ?? []) ids[m.external_ref] = m.test_case_id;
      step(`sync ${origin}: ${obs.length} observations committed`);
    }
    api = await cookieApi(ctx);

    // humanize some machine cases (set target), approve some
    for (const [ref, h] of Object.entries(HUMANIZE)) {
      const id = ids[ref];
      if (!id) throw new Error(`no mapping for ${ref}`);
      let tc = must(await api.get(`/api/v1/projects/${pid}/testcases/${id}`), 200, 'get tc');
      tc = must(await api.patch(`/api/v1/projects/${pid}/testcases/${id}`, { target: h.target }, { 'if-match': `"${tc.version}"` }), 200, `patch ${ref}`);
      if (h.approve) must(await api.patch(`/api/v1/projects/${pid}/testcases/${id}`, { status: 'approved' }, { 'if-match': `"${tc.version}"` }), 200, `approve ${ref}`);
    }
    step(`humanized ${Object.keys(HUMANIZE).length} machine cases`);

    // second sync: changed fingerprints → drift; missing refs → stale
    for (const origin of [API_ORIGIN, E2E_ORIGIN]) {
      const obs = MACHINE_CASES.filter((m) => m[0] === origin && !STALE_REFS.includes(m[1])).map((m) => {
        if (!DRIFT_REFS.includes(m[1])) return observation(...m, 'fp-1');
        const o = observation(...m, 'fp-2');
        o.observed.given = `${o.observed.given}（コード側で前提条件が変更された）`;
        o.observed.then = `${o.observed.then}。さらに監査ログが 1 件記録される`;
        return o;
      });
      await runSync(sat, pid, origin, obs);
      step(`resync ${origin}: drift ${DRIFT_REFS.filter((r) => obs.some((o) => o.external_ref === r)).length}, stale ${STALE_REFS.length}`);
    }
    await sat.dispose();

    // human cases
    for (const h of HUMAN_CASES) {
      const { archive, ...body } = h;
      const tc = must(await api.post(`/api/v1/projects/${pid}/testcases`, body), 201, `create ${h.title}`);
      if (archive) must(await api.del(`/api/v1/projects/${pid}/testcases/${tc.id}`), 200, 'archive');
    }
    step(`created ${HUMAN_CASES.length} human cases (1 archived)`);
  }

  await ctx.close();
  return record;
}

// ---------------------------------------------------------------------------------------------
// Discovery of ids needed by the screens (works with or without a fresh seed)
// ---------------------------------------------------------------------------------------------

async function discover(adminCtx, pid) {
  const api = await cookieApi(adminCtx);
  const all = await listAll(api, `/api/v1/projects/${pid}/testcases`);
  const drifted = all.find((t) => t.drift && t.status !== 'archived');
  const stale = all.find((t) => t.is_stale && t.status !== 'archived') ?? all.find((t) => t.is_stale);
  const machineDraft = all.filter((t) => t.ownership === 'machine' && t.status === 'draft' && !t.is_stale);
  const humanDraft = all.find((t) => t.ownership === 'human' && t.status === 'draft' && !t.drift);
  const tokens = (await listAll(api, `/api/v1/projects/${pid}/tokens`)).filter((t) => !t.revoked_at);
  const users = await listAll(api, '/api/v1/users');
  return {
    drifted: drifted?.id,
    stale: stale?.id,
    machineDraft: machineDraft[0]?.id,
    bulkIds: machineDraft.slice(0, 3).map((t) => t.id),
    draftForStatus: (humanDraft ?? machineDraft[0])?.id,
    token: tokens.find((t) => t.name === SEED.seedTokenName)?.id ?? tokens[0]?.id,
    editorUser: users.find((u) => u.email === SEED.editor.email)?.id,
    counts: { testcases: all.length, drift: all.filter((t) => t.drift).length, stale: all.filter((t) => t.is_stale).length },
  };
}

// ---------------------------------------------------------------------------------------------
// Capture
// ---------------------------------------------------------------------------------------------

const report = { base_url: BASE_URL, captured_at: new Date().toISOString(), viewports: VIEWPORTS, screens: [], skipped: [] };

async function shoot(page, vp, name, { expectTestId } = {}) {
  const dir = path.join(OUT, vp.name);
  fs.mkdirSync(dir, { recursive: true });
  await page.waitForLoadState('load');
  if (expectTestId) {
    try { await page.getByTestId(expectTestId).first().waitFor({ state: 'attached', timeout: 5000 }); }
    catch { log(`WARN ${vp.name}/${name}: testid "${expectTestId}" not found at ${page.url()}`); }
  }
  await page.evaluate(() => document.fonts?.ready).catch(() => {});
  const m = await page.evaluate(() => {
    const se = document.scrollingElement || document.documentElement;
    const vw = window.innerWidth;
    const offenders = [];
    if (se.scrollWidth > vw) {
      for (const el of document.querySelectorAll('body *')) {
        const r = el.getBoundingClientRect();
        if (r.right > vw + 1 && r.width > 0) {
          const id = el.getAttribute('data-testid');
          offenders.push(`${el.tagName.toLowerCase()}${id ? `[data-testid=${id}]` : ''} right=${Math.round(r.right)}`);
          if (offenders.length >= 8) break;
        }
      }
    }
    return { scrollWidth: se.scrollWidth, innerWidth: vw, scrollHeight: se.scrollHeight, offenders };
  });
  const file = path.join(dir, `${name}.png`);
  await page.screenshot({ path: file, fullPage: true });
  const overflow = m.scrollWidth > m.innerWidth;
  const status = page.__lastStatus ?? null;
  report.screens.push({ viewport: vp.name, screen: name, url: page.url().replace(BASE_URL, ''), http_status: status, overflow, scrollWidth: m.scrollWidth, innerWidth: m.innerWidth, pageHeight: m.scrollHeight, offenders: m.offenders, file: path.relative(OUT, file).replaceAll('\\', '/') });
  console.log(`${vp.name.padEnd(7)} ${name.padEnd(40)} ${overflow ? `OVERFLOW ${m.scrollWidth}>${m.innerWidth}` : 'ok'}`);
}

async function go(page, p) {
  const r = await page.goto(url(p));
  page.__lastStatus = r?.status() ?? null;
  return r;
}

function skip(vp, name, why) {
  report.skipped.push({ viewport: vp?.name ?? '*', screen: name, reason: why });
  log(`SKIP ${vp?.name ?? '*'}/${name}: ${why}`);
}

/** Screen list: [name, async (env) => void]. env = { page, vp, ids, pid, ...contexts }. */
function screens(pid, ids) {
  const tc = (id, q = '') => `/projects/${pid}/testcases/${id}${q}`;
  const need = (v, what) => { if (!v) throw new SkipError(`no ${what} in data`); return v; };
  return [
    ['02-login', async ({ anon, vp }) => { await go(anon, '/login'); await shoot(anon, vp, '02-login', { expectTestId: 'login-form' }); }],
    ['03-login-validation-error', async ({ anonNoJs, vp }) => {
      await go(anonNoJs, '/login');
      await anonNoJs.getByTestId('login-email').fill('not-an-email');
      await submit(anonNoJs, anonNoJs.getByTestId('login-submit'));
      anonNoJs.__lastStatus = null;
      await shoot(anonNoJs, vp, '03-login-validation-error', { expectTestId: 'login-email-error' });
    }],
    ['04-projects', async ({ admin, vp }) => { await go(admin, '/projects'); await shoot(admin, vp, '04-projects', { expectTestId: 'project-table' }); }],
    ['05-projects-new', async ({ admin, vp }) => { await go(admin, '/projects/new'); await shoot(admin, vp, '05-projects-new', { expectTestId: 'project-create-dialog' }); }],
    ['06-testcases-list', async ({ admin, vp }) => { await go(admin, `/projects/${pid}/testcases`); await shoot(admin, vp, '06-testcases-list', { expectTestId: 'testcase-table' }); }],
    ['07-testcases-list-drift-filter', async ({ admin, vp }) => { await go(admin, `/projects/${pid}/testcases?drift=true`); await shoot(admin, vp, '07-testcases-list-drift-filter', { expectTestId: 'testcase-table' }); }],
    ['08-testcases-list-filtered-empty', async ({ admin, vp }) => { await go(admin, `/projects/${pid}/testcases?target=no-such-target-zzz`); await shoot(admin, vp, '08-testcases-list-filtered-empty', { expectTestId: 'empty-state-filtered' }); }],
    ['09-testcases-bulk-confirm', async ({ admin, vp }) => {
      if (!ids.bulkIds.length) throw new SkipError('no machine draft cases for bulk');
      const q = ids.bulkIds.map((i) => `ids[]=${i}`).join('&');
      await go(admin, `/projects/${pid}/testcases/bulk-confirm?action=approve&${q}`);
      await shoot(admin, vp, '09-testcases-bulk-confirm', { expectTestId: 'bulk-confirm-dialog' });
    }],
    ['10-testcase-new', async ({ admin, vp }) => { await go(admin, `/projects/${pid}/testcases/new`); await shoot(admin, vp, '10-testcase-new', { expectTestId: 'testcase-create-form' }); }],
    ['11-testcase-new-validation-error', async ({ adminNoJs, vp }) => {
      await go(adminNoJs, `/projects/${pid}/testcases/new`);
      await submit(adminNoJs, adminNoJs.getByTestId('btn-create'));
      adminNoJs.__lastStatus = null;
      await shoot(adminNoJs, vp, '11-testcase-new-validation-error', { expectTestId: 'error-title' });
    }],
    ['12-testcase-detail-basic-info', async ({ admin, vp }) => { await go(admin, tc(need(ids.drifted, 'drifted case'), '?tab=basic-info')); await shoot(admin, vp, '12-testcase-detail-basic-info', { expectTestId: 'testcase-basic-info' }); }],
    ['13-testcase-detail-gherkin', async ({ admin, vp }) => { await go(admin, tc(need(ids.drifted, 'drifted case'), '?tab=gherkin')); await shoot(admin, vp, '13-testcase-detail-gherkin', { expectTestId: 'gherkin-tab-content' }); }],
    ['14-testcase-detail-diff', async ({ admin, vp }) => { await go(admin, tc(need(ids.drifted, 'drifted case'), '?tab=diff')); await shoot(admin, vp, '14-testcase-detail-diff', { expectTestId: 'diff-tab-content' }); }],
    ['15-testcase-detail-history', async ({ admin, vp }) => { await go(admin, tc(need(ids.drifted, 'drifted case'), '?tab=history')); await shoot(admin, vp, '15-testcase-detail-history', { expectTestId: 'history-tab-content' }); }],
    ['16-testcase-detail-identities', async ({ admin, vp }) => { await go(admin, tc(need(ids.drifted, 'drifted case'), '?tab=identities')); await shoot(admin, vp, '16-testcase-detail-identities', { expectTestId: 'identity-tab-content' }); }],
    ['17-testcase-detail-stale', async ({ admin, vp }) => { await go(admin, tc(need(ids.stale, 'stale case'), '?tab=identities')); await shoot(admin, vp, '17-testcase-detail-stale', { expectTestId: 'badge-stale' }); }],
    ['18-testcase-detail-machine', async ({ admin, vp }) => { await go(admin, tc(need(ids.machineDraft, 'machine draft case'))); await shoot(admin, vp, '18-testcase-detail-machine', { expectTestId: 'testcase-basic-info' }); }],
    ['19-testcase-edit', async ({ admin, vp }) => { await go(admin, tc(need(ids.drifted, 'drifted case'), '/edit')); await shoot(admin, vp, '19-testcase-edit', { expectTestId: 'testcase-edit-form' }); }],
    ['20-testcase-edit-machine-warning', async ({ admin, vp }) => { await go(admin, tc(need(ids.machineDraft, 'machine draft case'), '/edit')); await shoot(admin, vp, '20-testcase-edit-machine-warning', { expectTestId: 'dialog-machine-warning' }); }],
    ['21-testcase-status-confirm', async ({ admin, vp }) => { await go(admin, tc(need(ids.draftForStatus, 'draft case'), '/status-confirm?to=approved')); await shoot(admin, vp, '21-testcase-status-confirm'); }],
    ['22-testcase-accept-fingerprint-confirm', async ({ admin, vp }) => { await go(admin, tc(need(ids.drifted, 'drifted case'), '/accept-fingerprint-confirm')); await shoot(admin, vp, '22-testcase-accept-fingerprint-confirm', { expectTestId: 'dialog-confirm-accept-fp' }); }],
    ['23-tokens', async ({ admin, vp }) => { await go(admin, `/projects/${pid}/tokens`); await shoot(admin, vp, '23-tokens', { expectTestId: 'token-table' }); }],
    ['24-tokens-new', async ({ admin, vp }) => { await go(admin, `/projects/${pid}/tokens/new`); await shoot(admin, vp, '24-tokens-new', { expectTestId: 'token-issue-dialog' }); }],
    ['25-tokens-issued', async ({ admin, adminApi, vp }) => {
      await go(admin, `/projects/${pid}/tokens/new`);
      await admin.getByTestId('token-issue-name-input').fill(`screenshot-${vp.name}`);
      await submit(admin, admin.getByTestId('token-issue-submit'));
      admin.__lastStatus = null;
      await shoot(admin, vp, '25-tokens-issued', { expectTestId: 'token-result-plaintext' });
      // revoke the throw-away token again (API), so it cannot be used
      const list = await listAll(adminApi, `/api/v1/projects/${pid}/tokens`);
      for (const t of list.filter((x) => x.name === `screenshot-${vp.name}` && !x.revoked_at)) await adminApi.del(`/api/v1/projects/${pid}/tokens/${t.id}`);
    }],
    ['26-tokens-revoke-confirm', async ({ admin, vp }) => { await go(admin, `/projects/${pid}/tokens/${need(ids.token, 'active token')}/revoke-confirm`); await shoot(admin, vp, '26-tokens-revoke-confirm', { expectTestId: 'token-revoke-confirm-form' }); }],
    ['27-admin-users', async ({ admin, vp }) => { await go(admin, '/admin/users'); await shoot(admin, vp, '27-admin-users', { expectTestId: 'user-table' }); }],
    ['28-admin-users-new', async ({ admin, vp }) => { await go(admin, '/admin/users/new'); await shoot(admin, vp, '28-admin-users-new', { expectTestId: 'user-create-dialog' }); }],
    ['29-admin-users-edit', async ({ admin, vp }) => { await go(admin, `/admin/users/${need(ids.editorUser, 'editor user')}/edit`); await shoot(admin, vp, '29-admin-users-edit', { expectTestId: 'user-edit-dialog' }); }],
    ['30-profile', async ({ admin, vp }) => { await go(admin, '/profile'); await shoot(admin, vp, '30-profile', { expectTestId: 'profile-title' }); }],
    ['31-not-found-404', async ({ admin, vp }) => { await go(admin, '/no-such-page-for-capture'); await shoot(admin, vp, '31-not-found-404'); }],
    ['32-forbidden-403-viewer', async ({ viewer, vp }) => { await go(viewer, '/admin/users'); await shoot(viewer, vp, '32-forbidden-403-viewer', { expectTestId: 'page-403-title' }); }],
    ['33-testcases-list-viewer', async ({ viewer, vp }) => { await go(viewer, `/projects/${pid}/testcases`); await shoot(viewer, vp, '33-testcases-list-viewer', { expectTestId: 'testcase-table' }); }],
  ];
}

class SkipError extends Error {}

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch(process.env.PW_CHROMIUM_PATH ? { executablePath: process.env.PW_CHROMIUM_PATH } : {});
  try {
    // S-01: only capturable before the instance is set up
    if (!(await isSetUp(browser))) {
      for (const vp of VIEWPORTS) {
        const ctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height } });
        const page = await ctx.newPage();
        await go(page, '/setup');
        await shoot(page, vp, '01-setup', { expectTestId: 'setup-form' });
        // validation state (JS-free, server-rendered)
        await page.getByTestId('setup-admin-email').fill('not-an-email');
        await submit(page, page.getByTestId('setup-submit'));
        page.__lastStatus = null;
        await shoot(page, vp, '01b-setup-validation-error', { expectTestId: 'setup-admin-email-error' });
        await ctx.close();
      }
    } else {
      skip(null, '01-setup', 'instance already set up (/setup redirects to /login)');
      // keep the S-01 entries of an earlier run into the same directory (the PNGs are still there)
      const prevFile = path.join(OUT, 'report.json');
      if (fs.existsSync(prevFile)) {
        const prev = JSON.parse(fs.readFileSync(prevFile, 'utf8'));
        for (const e of prev.screens ?? []) {
          if (e.screen.startsWith('01') && fs.existsSync(path.join(OUT, e.file))) report.screens.push({ ...e, carried_over: true });
        }
      }
    }

    const seedRecord = await seed(browser);
    const adminCtx0 = await login(browser, SEED.admin);
    const pid = seedRecord.project_id;
    const ids = await discover(adminCtx0, pid);
    await adminCtx0.close();
    seedRecord.discovered = ids;
    fs.writeFileSync(path.join(OUT, 'seed.json'), JSON.stringify(seedRecord, null, 2));
    log('ids', JSON.stringify(ids));

    for (const vp of VIEWPORTS) {
      const viewport = { width: vp.width, height: vp.height };
      const adminCtx = await login(browser, SEED.admin, viewport);
      const adminNoJsCtx = await browser.newContext({ viewport, javaScriptEnabled: false, storageState: await adminCtx.storageState() });
      const viewerCtx = await login(browser, SEED.viewer, viewport);
      const anonCtx = await browser.newContext({ viewport });
      const anonNoJsCtx = await browser.newContext({ viewport, javaScriptEnabled: false });
      const env = {
        vp,
        admin: await adminCtx.newPage(),
        adminNoJs: await adminNoJsCtx.newPage(),
        viewer: await viewerCtx.newPage(),
        anon: await anonCtx.newPage(),
        anonNoJs: await anonNoJsCtx.newPage(),
        adminApi: await cookieApi(adminCtx),
      };
      for (const [name, fn] of screens(pid, ids)) {
        if (ONLY && !ONLY.test(name)) continue;
        try { await fn(env); }
        catch (e) {
          if (e instanceof SkipError) skip(vp, name, e.message);
          else { skip(vp, name, `error: ${e.message.split('\n')[0]}`); }
        }
      }
      for (const c of [adminCtx, adminNoJsCtx, viewerCtx, anonCtx, anonNoJsCtx]) await c.close();
    }
  } finally {
    await browser.close();
  }

  const byVp = Object.fromEntries(VIEWPORTS.map((v) => [v.name, report.screens.filter((s) => s.viewport === v.name).length]));
  report.summary = {
    captured_per_viewport: byVp,
    overflow: report.screens.filter((s) => s.overflow).map((s) => `${s.viewport}/${s.screen} (${s.scrollWidth}>${s.innerWidth})`),
    skipped: report.skipped.length,
  };
  fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify(report, null, 2));
  log('summary', JSON.stringify(report.summary, null, 2));
}

main().catch((e) => { console.error(e); process.exit(1); });

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const { stripTypeScriptTypes } = require('node:module');

const root = path.join(__dirname, '..');
const pos = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const online = fs.readFileSync(path.join(root, 'cardapio online.html'), 'utf8');
const bridge = fs.readFileSync(path.join(root, 'supabase', 'functions', 'order-bridge', 'index.ts'), 'utf8');

function extract(source, start, end, name, context = {}, typescript = false) {
    const first = source.indexOf(start);
    const last = source.indexOf(end, first);
    assert.ok(first !== -1 && last !== -1);
    let code = source.slice(first, last);
    if (typescript) code = stripTypeScriptTypes(code);
    vm.runInNewContext(`${code}\nthis.fn = ${name};`, context);
    return context.fn;
}

test('new delivery and pickup orders remain unpaid regardless of the initial payment selection', () => {
    const context = {
        S: { seq: 1, orders: [] },
        caixaAberto: () => false,
        upsertCli() {},
        payOrder() { throw new Error('Payment must not be registered at order creation'); },
        renderAll() {},
        toast() { throw new Error('Order creation should not require an open cash session'); }
    };
    const finalize = extract(pos, '        function finalize(', '        function payOrder(', 'finalize', context);
    for (const order of [
        { type: 'DELIVERY', taxa: 6, items: [{ qty: 1, price: 20 }] },
        { type: 'BALCAO', serviceType: 'RETIRADA', items: [{ qty: 1, price: 20 }] }
    ]) {
        finalize(order, 'PIX');
        assert.equal(order.paid, false);
        assert.equal(order.status, 'PENDENTE');
    }
});

test('online cash change payload is validated, while old online orders remain compatible', { skip: typeof stripTypeScriptTypes !== 'function' }, () => {
    const build = extract(online, '        function roundOnlineMoney(', '        function createOnlineOrderIdentity(', 'buildOnlineOrderPayload');
    const validate = extract(bridge, 'function isValidOrder(', 'Deno.serve(', 'isValidOrder', {}, true);
    const form = {
        customerName: 'Cliente', customerPhone: '(77) 99999-9999', deliveryType: 'delivery',
        address: 'Rua 1', neighborhood: 'Centro', complement: '', deliveryFee: 5, payment: 'Dinheiro',
        needsChange: true, cashChangeFor: 50
    };
    const payload = build(form, [{ name: 'Pizza', size: 'Padrão', qty: 1, price: 20 }]);
    assert.equal(payload.total, 25);
    assert.equal(payload.neighborhood, 'Centro');
    assert.equal(payload.cashChangeFor, 50);
    assert.equal(validate(payload), true);
    assert.equal(validate({ ...payload, cashChangeFor: 24 }), false);
    assert.equal(validate({ ...payload, cashChangeFor: 50.001 }), false);
    assert.equal(validate({ ...payload, payment: 'Pix' }), false);
    assert.equal(validate({ ...payload, needsChange: false }), false);
    delete payload.needsChange;
    delete payload.cashChangeFor;
    assert.equal(validate(payload), true);
});

test('online cash change is preserved when the order is imported for printing', async () => {
    let imported;
    const context = {
        S: { orders: [], menu: { svc: 10 } },
        KEY: 'state',
        localStorage: { setItem() {} },
        supabaseClient: { from: () => ({ upsert: async () => ({ error: null }) }) },
        save: async () => true,
        sharedStateSaveCount: 0,
        shouldDelegateAcceptedOnlinePrint: () => false,
        formatBrazilPhone: value => value || '',
        finalize: order => { imported = order; return order; },
        callOrderBridge: async () => {}
    };
    const importOrder = extract(pos, '        async function importAcceptedOnlineOrder(', '        function switchTab(', 'importAcceptedOnlineOrder', context);
    await importOrder({
        id: 'online',
        payload: {
            deliveryType: 'delivery', payment: 'Dinheiro', needsChange: true,
            cashChangeFor: 50, total: 25, items: [{ name: 'Pizza', qty: 1, price: 20 }]
        }
    });
    assert.equal(imported.needsChange, true);
    assert.equal(imported.cashChangeFor, 50);
    assert.equal(imported.payPref, 'Dinheiro');
});

test('delivery payment forecast accepts a complete split and preserves cash change', () => {
    const context = {
        PAYS: ['Dinheiro', 'PIX', 'Cartão de Crédito', 'Cartão de Débito'],
        money: value => `R$ ${Number(value).toFixed(2)}`
    };
    const validate = extract(
        pos,
        '        function calculatePaymentAmounts(',
        '        function readPaymentDraft(',
        'validateOrderPaymentPlan',
        context
    );
    const split = validate(35, [
        { method: 'Dinheiro', amount: '20' },
        { method: 'PIX', amount: '15' }
    ]);
    assert.equal(split.error, '');
    assert.deepEqual(JSON.parse(JSON.stringify(split.paymentPlan)), [
        { method: 'Dinheiro', amount: 20 },
        { method: 'PIX', amount: 15 }
    ]);

    const withChange = validate(30, [
        { method: 'Dinheiro', amount: '20' },
        { method: 'PIX', amount: '15' }
    ]);
    assert.equal(withChange.changeCents, 500);
    assert.equal(withChange.cashReceivedCents, 2000);
    assert.match(validate(30, [
        { method: 'Dinheiro', amount: '10' },
        { method: 'PIX', amount: '10' }
    ]).error, /Ainda falta/);
});

test('creating a delivery stores split payment only as an unconfirmed forecast', async () => {
    const elements = new Map([
        ['o-type', { value: 'DELIVERY' }],
        ['o-pay', { value: 'Pagar depois' }],
        ['o-payment-plan', { classList: { contains: () => false } }],
        ['o-payment-plan-lines', {
            querySelectorAll: () => [
                { querySelector: selector => ({ value: selector === 'select' ? 'Dinheiro' : '20' }) },
                { querySelector: selector => ({ value: selector === 'select' ? 'PIX' : '15' }) }
            ]
        }],
        ['o-print', { checked: true }],
        ['o-cli', { value: 'Cliente' }],
        ['o-counter-cli', { value: '' }],
        ['o-tel', { value: '' }],
        ['o-end', { value: 'Rua 1' }],
        ['o-busca', { value: '' }],
        ['o-bairro', { value: 'Centro' }],
        ['o-taxa', { value: '5' }],
        ['o-change-for', { value: '' }],
        ['o-change-needed', { checked: false }],
        ['o-conf', { checked: false }],
        ['o-conf-box', { classList: { add() {} } }],
        ['o-busca-res', { classList: { add() {} } }]
    ]);
    let created;
    const context = {
        cashStatusSyncPending: false, deliveryEditPending: false, orderCreationPending: false,
        sharedStateSaveCount: 0, supabaseClient: null,
        qzSettings: { enabled: false, automatic: false },
        isPrintAgentConnected: () => false, isSharedPrintAgentOnline: () => false,
        scheduleAutomaticOrderPrint() {}, notifyCommittedOrder() {},
        cart: [{ name: 'Pizza', qty: 1, price: 30 }], currentUser: { id: 1, name: 'Caixa' },
        S: { menu: { svc: 10 } }, $: id => elements.get(id), cartTaxa: () => 5, cartSub: () => 30, cartSvc: () => 0,
        parseDeliveryFee: value => {
            const raw = String(value ?? '').trim();
            if (!/^\d+(?:\.\d{1,2})?$/.test(raw)) return null;
            const fee = Number(raw);
            return Number.isFinite(fee) && fee >= 0 && fee <= 1000 ? fee : null;
        },
        formatBrazilPhone: value => value, caixaAberto: () => false, cliLoaded: false,
        PAYS: ['Dinheiro', 'PIX', 'Cartão de Crédito', 'Cartão de Débito'],
        readOrderPaymentPlan: () => [
            { method: 'Dinheiro', amount: '20' },
            { method: 'PIX', amount: '15' }
        ],
        calculatePaymentAmounts: () => { throw new Error('Use the production payment plan validator'); },
        finalize: order => { created = order; order.id = 1; order.total = 35; order.paid = false; return order; },
        save: async () => false, toast() {}, renderCart() {}, toggleOrderPaymentPlan() {}
    };
    context.validateOrderPaymentPlan = extract(
        pos,
        '        function calculatePaymentAmounts(',
        '        function readPaymentDraft(',
        'validateOrderPaymentPlan',
        context
    );
    const createOrder = extract(
        pos,
        '        async function createOrder(',
        '        function receive(',
        'createOrder',
        context
    );
    await createOrder();
    assert.equal(created.paid, false);
    assert.equal(created.pay, undefined);
    assert.equal(created.payPref, 'Dinheiro + PIX');
    assert.deepEqual(JSON.parse(JSON.stringify(created.paymentPlan)), [
        { method: 'Dinheiro', amount: 20 },
        { method: 'PIX', amount: 15 }
    ]);
});

test('receiving a delivery preloads its forecast as editable payment lines', () => {
    const order = {
        id: 9, type: 'DELIVERY', status: 'PRONTO', total: 35, payPref: 'Dinheiro + PIX',
        paymentPlan: [{ method: 'Dinheiro', amount: 20 }, { method: 'PIX', amount: 15 }]
    };
    const elements = new Map();
    const element = id => {
        if (!elements.has(id)) elements.set(id, {
            classList: { toggle() {}, add() {}, remove() {} },
            value: '', textContent: '', innerHTML: '', checked: false
        });
        return elements.get(id);
    };
    const paymentLines = [];
    const context = {
        PAYS: ['Dinheiro', 'PIX', 'Cartão de Crédito', 'Cartão de Débito'],
        pendingPaymentTarget: null, printedWaiterPreviews: new Map(),
        isOrderOpen: entry => !entry.paid, money: value => `R$ ${value}`,
        toast() {}, updatePaymentPreview() {},
        addPaymentLine: (method, amount) => paymentLines.push({ method, amount }),
        $: element
    };
    const openPayment = extract(
        pos,
        '        function openPaymentModal(',
        '        function addPaymentLine(',
        'openPaymentModal',
        context
    );
    openPayment([order]);
    assert.deepEqual(paymentLines, [
        { method: 'Dinheiro', amount: 20 },
        { method: 'PIX', amount: 15 }
    ]);
});

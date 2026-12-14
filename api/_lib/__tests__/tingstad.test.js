import { afterEach, describe, expect, it, vi } from "vitest";
import {
  chooseDeliveryAddress,
  dialogText,
  findNewOrders,
  findPaymentPage,
  parseSummary,
  warningText,
  startCardPayment,
  createPurchaseList,
  createSession,
  listUrl,
  matchAddress,
  parseAddresses,
  pickAccount,
  placeOrder,
  prepareOrder,
} from "../tingstad.js";

afterEach(() => vi.unstubAllGlobals());

function response(status, body, cookies = []) {
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: { getSetCookie: () => cookies, get: () => null },
    text: async () => (typeof body === "string" ? body : JSON.stringify(body)),
    json: async () => body,
  };
}

// Fake tingstad.com: `known` article numbers can be added, everything else answers 500.
function mockTingstad({ known = [], loginWorks = true, taken = [] } = {}) {
  const calls = [];
  let loggedIn = false;
  vi.stubGlobal("fetch", vi.fn(async (url, opts = {}) => {
    const path = new URL(url).pathname;
    const body = opts.body && opts.headers["Content-Type"]?.includes("json") ? JSON.parse(opts.body) : null;
    calls.push({ path, body, cookie: opts.headers.Cookie });
    if (path === "/se-sv") return response(200, "<html>", ["CartNode=abc; path=/"]);
    if (path === "/se-sv/fixed/login") {
      loggedIn = loginWorks;
      return response(200, { status: loginWorks ? "ok" : "error" }, loginWorks ? ["Login=tok; path=/; HttpOnly"] : []);
    }
    if (path === "/UserLogin/LoginUser") return response(200, "<html>");
    if (path === "/se-sv/fixed/getlogindetails") {
      return response(200, [{ Key: "user_id", Value: "1" }, { Key: "successful_login", Value: loggedIn }]);
    }
    if (path.endsWith("/createlistandaddproduct")) {
      if (taken.includes(body.name)) {
        return response(200, {
          status: "error",
          content: '<div class="modal-header"><h5>Fel</h5></div><p>Du har redan en lista med samma namn.</p><button>OK</button><script>$("#main-modal").on("x", function () {});</script>',
        });
      }
      return known.includes(body.productNumber)
        ? response(200, { status: "ok", data: { listId: 4711, listName: body.name } })
        : response(500, "<div>Internt fel</div>");
    }
    if (path.endsWith("/addtolist")) {
      return known.includes(body.productNumber) ? response(200, { status: "ok" }) : response(500, "<div>Internt fel</div>");
    }
    return response(404, "");
  }));
  return calls;
}

describe("pickAccount", () => {
  const raw = JSON.stringify({
    "Woso Emporia": { username: "emporia", password: "x" },
    default: { username: "main", password: "y" },
  });

  it("matches the location name case-insensitively", () => {
    expect(pickAccount(raw, { locationName: "woso emporia" }).username).toBe("emporia");
  });

  it("falls back to default", () => {
    expect(pickAccount(raw, { locationName: "Chao Centralen" }).username).toBe("main");
  });

  it("throws when nothing matches and there is no default", () => {
    const only = JSON.stringify({ "Woso Emporia": { username: "emporia", password: "x" } });
    expect(() => pickAccount(only, { locationName: "T7" })).toThrow(/Inget Tingstad-konto/);
  });

  it("throws when the env variable is missing", () => {
    expect(() => pickAccount(undefined, { locationName: "T7" })).toThrow(/TINGSTAD_ACCOUNTS saknas/);
  });
});

describe("login", () => {
  it("keeps cookies between requests", async () => {
    const calls = mockTingstad();
    const session = createSession();
    await session.login({ username: "u", password: "p" });
    const check = calls.find((c) => c.path === "/se-sv/fixed/getlogindetails");
    expect(check.cookie).toContain("CartNode=abc");
    expect(check.cookie).toContain("Login=tok");
  });

  it("throws when Tingstad does not report a successful login", async () => {
    mockTingstad({ loginWorks: false });
    await expect(createSession().login({ username: "u", password: "bad" })).rejects.toThrow(/misslyckades/);
  });
});

describe("createPurchaseList", () => {
  it("creates the list with the first article and adds the rest", async () => {
    const calls = mockTingstad({ known: ["7981", "143138"] });
    const result = await createPurchaseList(createSession(), "wOrder Emporia", [
      { name: "Servett", quantity: 2, tingstad_id: "7981", tingstad_alt_id: null },
      { name: "Bägare", quantity: 5, tingstad_id: "143138", tingstad_alt_id: null },
    ]);
    expect(result.listId).toBe(4711);
    expect(result.url).toBe(listUrl(4711));
    expect(result.added.map((a) => a.artnr)).toEqual(["7981", "143138"]);
    expect(result.failed).toEqual([]);
    const add = calls.find((c) => c.path.endsWith("/addtolist"));
    expect(add.body).toEqual({ id: 4711, productNumber: "143138", quantity: 5, ticketId: "" });
  });

  it("falls back to the alternative article and reports what failed", async () => {
    mockTingstad({ known: ["ALT1", "7981"] });
    const result = await createPurchaseList(createSession(), "wOrder", [
      { name: "Slut", quantity: 1, tingstad_id: "GONE", tingstad_alt_id: "ALT1" },
      { name: "Finns ej", quantity: 1, tingstad_id: "NOPE", tingstad_alt_id: null },
      { name: "Servett", quantity: 3, tingstad_id: "7981", tingstad_alt_id: null },
      { name: "Omappad", quantity: 1, tingstad_id: null, tingstad_alt_id: null },
    ]);
    expect(result.added).toEqual([
      { name: "Slut", artnr: "ALT1", quantity: 1, usedAlt: true },
      { name: "Servett", artnr: "7981", quantity: 3, usedAlt: false },
    ]);
    expect(result.failed.map((f) => f.name)).toEqual(["Finns ej", "Omappad"]);
  });

  it("picks another name when the account already has a list with that name", async () => {
    mockTingstad({ known: ["7981"], taken: ["wOrder Emporia", "wOrder Emporia (2)"] });
    const result = await createPurchaseList(createSession(), "wOrder Emporia", [
      { name: "Servett", quantity: 1, tingstad_id: "7981", tingstad_alt_id: null },
    ]);
    expect(result.listId).toBe(4711);
    expect(result.listName).toBe("wOrder Emporia (3)");
  });

  it("reports Tingstad's own error text", async () => {
    mockTingstad({ known: ["7981"], taken: ["A", "A (2)", "A (3)", "A (4)", "A (5)"] });
    const result = await createPurchaseList(createSession(), "A", [
      { name: "Servett", quantity: 1, tingstad_id: "7981", tingstad_alt_id: null },
    ]);
    expect(result.listId).toBeNull();
    expect(result.failed[0].detail).toContain("Fel Du har redan en lista med samma namn.");
    expect(result.failed[0].detail).not.toContain("main-modal");
  });

  it("returns no list when nothing could be added", async () => {
    mockTingstad({ known: [] });
    const result = await createPurchaseList(createSession(), "wOrder", [
      { name: "Finns ej", quantity: 1, tingstad_id: "NOPE", tingstad_alt_id: null },
    ]);
    expect(result.listId).toBeNull();
    expect(result.url).toBeNull();
    expect(result.failed).toHaveLength(1);
  });
});

// The "Ändra leveransadress" modal as Tingstad renders it.
function addressModal(selectedId) {
  const row = (id, label, lines) => `
    <div><input name="address.id" type="hidden" value="${id}" id="address_id">
      <div><label><input name="selectedAddressId" type="radio" value="${id}"${id === selectedId ? ' checked="checked"' : ""}>
        ${label}</label>
        <div>${lines.map((l) => `<span>${l}</span>`).join("")}</div></div></div>`;
  return `<form id="ajax_form" action="/se-sv/fixed/account/updateDefaultAddress">
    ${row("331660", "WOSO SUSHI &amp; SALAD", ["1 - WOSO SUSHI &amp; SALAD", "HYLLIE STATIONSVÄG 22", "215 32 MALMÖ"])}
    ${row("544005", "IZAKAI EMPORIA", ["IZAKAI EMPORIA", "HYLLIE STATIONSVÄG 22", "215 32 MALMÖ"])}
    ${row("437503", "NN IMPORT (WOSO)", ["NN IMPORT (WOSO)", "Silverviksgatan 3"])}
  </form>`;
}

function mockAddresses(initial = "331660") {
  const state = { selected: initial, posts: [] };
  vi.stubGlobal("fetch", vi.fn(async (url, opts = {}) => {
    const path = new URL(url).pathname;
    if (path.endsWith("/showDefaultDeliveryAddressModal")) return response(200, addressModal(state.selected));
    if (path.endsWith("/updateDefaultAddress")) {
      state.posts.push(opts.body);
      state.selected = new URLSearchParams(opts.body).get("selectedAddressId");
      return response(200, { status: "ok" });
    }
    return response(404, "");
  }));
  return state;
}

describe("delivery addresses", () => {
  const addresses = parseAddresses(addressModal("331660"));

  it("parses id, name, lines and the selected one", () => {
    expect(addresses).toEqual([
      { id: "331660", label: "WOSO SUSHI & SALAD", detail: "1 - WOSO SUSHI & SALAD, HYLLIE STATIONSVÄG 22, 215 32 MALMÖ", selected: true },
      { id: "544005", label: "IZAKAI EMPORIA", detail: "IZAKAI EMPORIA, HYLLIE STATIONSVÄG 22, 215 32 MALMÖ", selected: false },
      { id: "437503", label: "NN IMPORT (WOSO)", detail: "NN IMPORT (WOSO), Silverviksgatan 3", selected: false },
    ]);
  });

  it("matches a store by its name", () => {
    expect(matchAddress(addresses, { locationName: "Izakai Emporia" }).id).toBe("544005");
  });

  it("does not guess when the name fits no single address", () => {
    expect(matchAddress(addresses, { locationName: "Woso Emporia" })).toBeNull();
    expect(matchAddress(addresses, { locationName: "Woso" })).toBeNull(); // two addresses contain "woso"
  });

  it("prefers an explicit id, then the configured text", () => {
    expect(matchAddress(addresses, { addressId: "437503", locationName: "Izakai Emporia" }).id).toBe("437503");
    expect(matchAddress(addresses, { hint: "woso sushi", locationName: "Woso Emporia" }).id).toBe("331660");
  });

  it("switches the account default and confirms it", async () => {
    const state = mockAddresses("331660");
    const choice = await chooseDeliveryAddress(createSession(), { locationName: "Izakai Emporia" });
    expect(choice.address.id).toBe("544005");
    expect(choice.changed).toBe(true);
    expect(state.posts).toHaveLength(1);
    expect(state.posts[0]).toContain("selectedAddressId=544005");
    expect(state.posts[0]).toContain("address.id=331660");
  });

  it("leaves an already correct default alone", async () => {
    const state = mockAddresses("544005");
    const choice = await chooseDeliveryAddress(createSession(), { locationName: "Izakai Emporia" });
    expect(choice.address.id).toBe("544005");
    expect(choice.changed).toBe(false);
    expect(state.posts).toHaveLength(0);
  });

  it("offers the addresses when the store cannot be matched", async () => {
    const state = mockAddresses("331660");
    const choice = await chooseDeliveryAddress(createSession(), { locationName: "Woso Emporia" });
    expect(choice.address).toBeNull();
    expect(choice.addresses).toHaveLength(3);
    expect(state.posts).toHaveLength(0);
  });
});

// A fake Tingstad session-cart shop: cart, checkout form, totals, validation and order list.
function mockShop({ known = ["7981", "5982"], stale = [], selected = "544005", email = "", acceptOrder = true, ordersReadable = true, cardAnswer = null } = {}) {
  const state = { cart: [...stale], selected, orders: ["1000001"], validations: 0, placed: [] };
  const checkoutHtml = () => state.cart.length === 0
    ? "<main>Din kundvagn är tom.</main>"
    : `<form action="/se-sv/fixed/onepagecheckout/placeOrderCheckout?validateOnly=True" id="checkoutForm" method="post">
        <input name="CustomerType" type="hidden" value="Existing">
        <input name="PaymentType" type="hidden" value="Swish">
        <input name="CustomerInfo" type="hidden" value="">
        <input name="DeliveryAddressId" type="hidden" value="${state.selected}">
        <input name="LoggedInCustomerInformation.OrderReference" type="text" value="www">
        <input name="LoggedInCustomerInformation.OrderEmailCc" type="hidden" value="${email}">
        <input name="LoggedInCustomerInformation.ContactPhone" type="text" value="0700000000">
        <input name="OrderNumber" type="text" value="">
        <textarea name="OrderDeliveryNote"></textarea>
        <input name="PaymentType" type="radio" value="Invoice"><input name="PaymentType" type="radio" value="Swish" checked>
        <input name="ModelInfo" type="hidden" value="">
      </form>`;
  vi.stubGlobal("fetch", vi.fn(async (url, opts = {}) => {
    const { pathname, searchParams } = new URL(url);
    const form = () => new URLSearchParams(opts.body);
    if (pathname === "/se-sv/kassa") return response(200, checkoutHtml());
    if (pathname.endsWith("/cart/AddToCart")) {
      const nr = form().get("productNumber");
      if (!known.includes(nr)) return response(500, { errorMessage: "Produkten kunde inte hittas." });
      state.cart.push(nr);
      return response(200, { quantityTotal: state.cart.length, sku: nr });
    }
    if (pathname.endsWith("/showDefaultDeliveryAddressModal")) return response(200, addressModal(state.selected));
    if (pathname.endsWith("/updateDefaultAddress")) {
      state.selected = form().get("selectedAddressId");
      return response(200, { status: "ok" });
    }
    if (pathname.endsWith("/onepagecheckout/summary")) {
      return response(200, `<div>Varuvärde (exkl. moms) ${state.cart.length * 100},00SEK Moms ${state.cart.length * 25},00SEK Totalt att betala: ${state.cart.length * 125},00SEK</div>`);
    }
    if (pathname.endsWith("/onepagecheckout/placeOrderCheckout")) {
      const f = form();
      if (!f.get("LoggedInCustomerInformation.OrderEmailCc")) {
        return response(200, { Errors: [{ PropertyName: "LoggedInCustomerInformation.OrderEmailCc", Messages: ["Du måste fylla i det här fältet."] }], InvalidSections: ["customer-information"] });
      }
      if (searchParams.get("validateOnly") === "True") {
        state.validations++;
        return response(200, { success: true });
      }
      state.placed.push(Object.fromEntries(f));
      if (f.get("PaymentType") === "CreditCard" && cardAnswer) return cardAnswer;
      if (acceptOrder) {
        state.orders.push("1000002");
        state.cart = [];
      }
      return response(200, { success: acceptOrder });
    }
    if (pathname.endsWith("/orders-content")) {
      if (!ordersReadable) return response(200, "<p>fel</p>");
      return response(200, `<table><tr><th>Ordernummer</th></tr>${state.orders.map((nr) => `<tr><td>${nr}</td><td>2026-12-14</td></tr>`).join("")}</table>`);
    }
    return response(404, "");
  }));
  return state;
}

const order = {
  items: [
    { name: "Servett", quantity: 2, tingstad_id: "7981", tingstad_alt_id: null },
    { name: "Gaffel", quantity: 1, tingstad_id: "5982", tingstad_alt_id: null },
  ],
  locationName: "Izakai Emporia",
  email: "order@example.com",
  reference: "Izakai Emporia",
};

describe("prepareOrder", () => {
  it("fills the cart, picks the address and validates without placing", async () => {
    const state = mockShop({ selected: "331660" });
    const prepared = await prepareOrder(createSession(), order);
    expect(prepared.problems).toEqual([]);
    expect(prepared.added.map((a) => a.artnr)).toEqual(["7981", "5982"]);
    expect(prepared.address.id).toBe("544005");
    expect(prepared.summary.total).toBe(250);
    expect(state.validations).toBe(1);
    expect(state.placed).toEqual([]);
    const fields = Object.fromEntries(prepared.fields);
    expect(fields.PaymentType).toBe("Invoice");
    expect(prepared.fields.filter(([n, v]) => n === "PaymentType" && v !== "Invoice")).toEqual([]);
    expect(fields.DeliveryAddressId).toBe("544005");
    expect(fields["LoggedInCustomerInformation.OrderEmailCc"]).toBe("order@example.com");
    expect(fields["LoggedInCustomerInformation.OrderReference"]).toBe("www"); // Tingstad's own value is kept
  });

  it("refuses to build on a cart that already holds something", async () => {
    mockShop({ stale: ["9999"] });
    await expect(prepareOrder(createSession(), order)).rejects.toThrow(/inte tom/);
  });

  it("reports items that cannot be ordered and Tingstad's validation errors", async () => {
    mockShop({ known: ["7981"] });
    const prepared = await prepareOrder(createSession(), { ...order, email: "" });
    expect(prepared.failed).toEqual([{ index: 1, name: "Gaffel", artnr: "5982", quantity: 1, reason: "Produkten kunde inte hittas.", suggestedQuantity: null }]);
    expect(prepared.problems).toEqual(["OrderEmailCc: Du måste fylla i det här fältet."]);
  });

  it("asks for an address when the store cannot be matched", async () => {
    mockShop();
    const prepared = await prepareOrder(createSession(), { ...order, locationName: "Woso Emporia" });
    expect(prepared.address).toBeNull();
    expect(prepared.addresses).toHaveLength(3);
    expect(prepared.problems).toContain("Leveransadress måste väljas");
  });
});

describe("placeOrder", () => {
  it("places the order once and returns the new order number", async () => {
    const state = mockShop();
    const session = createSession();
    const outcome = await placeOrder(session, await prepareOrder(session, order));
    expect(outcome).toMatchObject({ placed: true, orderNumber: "1000002" });
    expect(state.placed).toHaveLength(1);
    expect(state.placed[0].PaymentType).toBe("Invoice");
  });

  it("reports an unknown outcome when nothing confirms the order", async () => {
    const state = mockShop({ acceptOrder: false });
    const session = createSession();
    const outcome = await placeOrder(session, await prepareOrder(session, order));
    expect(outcome.placed).toBeNull();
    expect(state.placed).toHaveLength(1);
  });

  it("trusts an emptied cart when the order list cannot be read", async () => {
    mockShop({ ordersReadable: false });
    const session = createSession();
    const outcome = await placeOrder(session, await prepareOrder(session, order));
    expect(outcome).toMatchObject({ placed: true, orderNumber: null });
  });
});

describe("card payment", () => {
  const card = { ...order, payment: "CreditCard" };

  it("validates and submits with card as payment type", async () => {
    const state = mockShop({ cardAnswer: response(200, { success: true, RedirectUrl: "https://pay.provider.se/p/abc" }) });
    const session = createSession();
    const prepared = await prepareOrder(session, card);
    expect(prepared.problems).toEqual([]);
    expect(prepared.fields.filter(([n]) => n === "PaymentType").map(([, v]) => v)).toEqual(["CreditCard", "CreditCard"]);
    const started = await startCardPayment(session, prepared);
    expect(started.payment).toEqual({ url: "https://pay.provider.se/p/abc" });
    expect(state.placed[0].PaymentType).toBe("CreditCard");
  });

  it("stops at a redirect off tingstad.com without following it", async () => {
    const redirect = { ...response(302, ""), headers: { getSetCookie: () => [], get: (h) => (h === "location" ? "https://pay.provider.se/start?id=1" : null) } };
    mockShop({ cardAnswer: redirect });
    const session = createSession();
    const started = await startCardPayment(session, await prepareOrder(session, card));
    expect(started.payment).toEqual({ url: "https://pay.provider.se/start?id=1" });
    expect(fetch.mock.calls.some(([url]) => String(url).includes("pay.provider.se"))).toBe(false);
  });

  it("reports when Tingstad's answer holds no payment page", async () => {
    mockShop({ cardAnswer: response(200, { success: true }) });
    const session = createSession();
    const started = await startCardPayment(session, await prepareOrder(session, card));
    expect(started.payment).toBeNull();
    expect(started.shape.jsonKeys).toEqual(["success"]);
  });

  it("follows Tingstad's script redirect to the provider", async () => {
    const script = { ...response(200, 'window.location = "/se-sv/kassa/betalning?orderId=12345678";'), headers: { getSetCookie: () => [], get: (h) => (h === "content-type" ? "application/javascript" : null) } };
    const state = mockShop({ cardAnswer: script });
    const real = fetch.getMockImplementation();
    fetch.mockImplementation(async (url, opts = {}) => {
      if (new URL(url).pathname === "/se-sv/kassa/betalning") {
        expect(opts.headers["X-Requested-With"]).toBeUndefined();
        return { ...response(302, ""), headers: { getSetCookie: () => [], get: (h) => (h === "location" ? "https://pay.provider.se/start?id=1" : null) } };
      }
      return real(url, opts);
    });
    const session = createSession();
    const started = await startCardPayment(session, await prepareOrder(session, card));
    expect(started.payment).toEqual({ url: "https://pay.provider.se/start?id=1" });
    expect(started.shape.answer).toBe('window.location = "/se-sv/kassa/betalning?…";');
    expect(state.placed).toHaveLength(1);
    expect(fetch.mock.calls.some(([url]) => String(url).includes("pay.provider.se"))).toBe(false);
  });

  it("reads a script redirect straight to the provider", () => {
    expect(findPaymentPage({ text: "window.location.replace('https://pay.provider.se/p/abc?t=1&amp;x=2')" })).toEqual({ url: "https://pay.provider.se/p/abc?t=1&x=2" });
    expect(findPaymentPage({ text: "window.location.href='/se-sv/kassa/tack'" })).toEqual({ next: "/se-sv/kassa/tack" });
  });

  it("ignores the doctype and reads a single-quoted provider form", () => {
    const page = `<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.0 Transitional//EN" "http://www.w3.org/TR/xhtml1/DTD/xhtml1-transitional.dtd">
      <html xmlns="http://www.w3.org/1999/xhtml"><head><title></title></head>
      <body onload="document.forms[0].submit()"><form method='post' action='https://secure.pay.com/start'>
      <input type='hidden' name='token' value='abc' /></form></body></html>`;
    expect(findPaymentPage({ text: page })).toEqual({ form: { action: "https://secure.pay.com/start", fields: [["token", "abc"]] } });
    expect(findPaymentPage({ text: page.replace(/<form[\s\S]*<\/form>/, "") })).toBeNull();
  });

  it("reads the form Tingstad's hand-over page builds in a script", () => {
    const page = `<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.0 Transitional//EN" "http://www.w3.org/TR/xhtml1/DTD/xhtml1-transitional.dtd">
      <html xmlns="http://www.w3.org/1999/xhtml"><body><form id="form1"><div></div></form></body><script type="text/javascript">
      function createHiddenInput(name, value){ var inputElement = document.createElement('input'); inputElement.setAttribute('name', name); return inputElement; }
      function createPaymentFormAndExecute(){ var formElement = document.createElement("form");
      formElement.setAttribute('method', 'post'); formElement.setAttribute('action', 'https://www.tingstad.com/fixed/payment/CreditCard');
      formElement.appendChild(createHiddenInput("ScriptSrc", "https://checkout.dibspayment.eu/v1/checkout.js?v=1"));
      formElement.appendChild(createHiddenInput("CheckoutKey", "live-key"));
      formElement.appendChild(createHiddenInput("ResponseUrl", "/se-sv/fixed/payment/complete?a=1\\u0026b=2"));
      formElement.appendChild(createHiddenInput("PaymentId", "0123abcd")); formElement.submit(); } createPaymentFormAndExecute();</script></html>`;
    expect(findPaymentPage({ text: page })).toEqual({
      form: {
        action: "https://www.tingstad.com/fixed/payment/CreditCard",
        fields: [
          ["ScriptSrc", "https://checkout.dibspayment.eu/v1/checkout.js?v=1"],
          ["CheckoutKey", "live-key"],
          ["ResponseUrl", "/se-sv/fixed/payment/complete?a=1&b=2"],
          ["PaymentId", "0123abcd"],
        ],
      },
    });
  });

  it("finds an auto-posting form to the provider", () => {
    const page = findPaymentPage({ text: '<form method="post" action="https://secure.pay.com/start"><input type="hidden" name="token" value="a&amp;b"></form>' });
    expect(page).toEqual({ form: { action: "https://secure.pay.com/start", fields: [["token", "a&b"]] } });
  });
});

describe("order summary and warnings", () => {
  it("takes the amount to pay, not the total without VAT", () => {
    const html = "<div>Varuvärde (exkl. moms) 2 253,00SEK NPA-avgift 190,64SEK Fraktkostnad 0,00SEK Totalt (exkl. moms) 2 444,09SEK Moms 610,91SEK Öresutjämning 0,45SEK Totalt att betala: 3 055,00SEK</div>";
    expect(parseSummary(html).total).toBe(3055);
  });

  it("falls back to the largest total", () => {
    expect(parseSummary("<p>Totalt exkl. moms 100,00SEK Moms 25,00SEK Totalt 125,00SEK</p>").total).toBe(125);
    expect(parseSummary("<p>inget</p>").total).toBeNull();
  });

  it("reads Tingstad's cart warnings in whatever shape they come", () => {
    expect(warningText([])).toBeNull();
    expect(warningText(undefined)).toBeNull();
    expect(warningText(["<b>Slut i lager</b>", { message: "Levereras vecka 2" }])).toBe("Slut i lager · Levereras vecka 2");
  });

  it("reads the text of the dialog a warning points at", async () => {
    const dialog = `<div class="modal-header"><h5>Information</h5></div><div class="modal-body">Det rekommenderade antalet för produkten 220282M är 10 infp. Vill du lägga till 10 infp i din varukorg?</div><a>Nej</a><a>Ja</a><script>$('#main-modal').on('x', function () {});</script>`;
    expect(dialogText(dialog)).toBe("Det rekommenderade antalet för produkten 220282M är 10 infp.");
    expect(warningText([{ Message: null, RenderUri: "/se-sv/fixed/cartdialogue/recomendQuantity?sku=1" }])).toBeNull();

    mockShop();
    const real = fetch.getMockImplementation();
    fetch.mockImplementation(async (url, opts = {}) => {
      const { pathname } = new URL(url);
      if (pathname.endsWith("/cartdialogue/recomendQuantity")) return response(200, dialog);
      if (pathname.endsWith("/cart/AddToCart") && new URLSearchParams(opts.body).get("productNumber") === "7981") {
        await real(url, opts);
        return response(200, { sku: "7981", warnings: [{ Message: null, RenderUri: "/se-sv/fixed/cartdialogue/recomendQuantity?sku=7981&quantity=2" }] });
      }
      return real(url, opts);
    });
    const prepared = await prepareOrder(createSession(), order);
    expect(prepared.added[0].warning).toBe("Det rekommenderade antalet för produkten 220282M är 10 infp.");
  });

  it("explains a refused quantity with the text of Tingstad's dialog", async () => {
    mockShop({ known: ["7981"] });
    const real = fetch.getMockImplementation();
    fetch.mockImplementation(async (url, opts = {}) => {
      const { pathname } = new URL(url);
      if (pathname.endsWith("/cartdialogue/forceQuantity")) {
        return response(200, '<h5>Information</h5><div>För att undvika transportskador säljs Minimoppgarn endast i helkartonger. En helkartong innehåller 3 enheter. Vill du beställa 3 enheter?</div><button>Nej</button><form><input type="hidden" name="productNumber" value="5982" /><input type="hidden" name="amount" value="3" /><button>Ja</button></form>');
      }
      if (pathname.endsWith("/cart/AddToCart") && new URLSearchParams(opts.body).get("productNumber") === "5982") {
        return response(500, { errorMessage: "Det gick inte att spara ändringarna.", actionUri: "/se-sv/fixed/cartdialogue/forceQuantity?sku=5982&quantity=1" });
      }
      return real(url, opts);
    });
    const prepared = await prepareOrder(createSession(), order);
    expect(prepared.failed).toEqual([{ index: 1, name: "Gaffel", artnr: "5982", quantity: 1, reason: "För att undvika transportskador säljs Minimoppgarn endast i helkartonger. En helkartong innehåller 3 enheter.", suggestedQuantity: 3 }]);
  });

  it("keeps the main article and passes the warning on", async () => {
    mockShop();
    const real = fetch.getMockImplementation();
    fetch.mockImplementation(async (url, opts = {}) => {
      if (new URL(url).pathname.endsWith("/cart/AddToCart") && new URLSearchParams(opts.body).get("productNumber") === "7981") {
        await real(url, opts);
        return response(200, { quantityTotal: 1, sku: "7981", warnings: ["Tillfälligt slut"] });
      }
      return real(url, opts);
    });
    const prepared = await prepareOrder(createSession(), order);
    expect(prepared.added.map((a) => [a.artnr, a.usedAlt, a.warning])).toEqual([["7981", false, "Tillfälligt slut"], ["5982", false, null]]);
  });
});

describe("findNewOrders", () => {
  it("finds the order that was not there before the payment", async () => {
    const state = mockShop();
    const session = createSession();
    expect(await findNewOrders(session, { known: ["1000001"], since: "2026-12-14" })).toEqual([]);
    state.orders.push("1000002");
    expect(await findNewOrders(session, { known: ["1000001"], since: "2026-12-14" })).toEqual([{ nr: "1000002", date: "2026-12-14" }]);
    expect(await findNewOrders(session, { known: ["1000001"], since: "2026-12-15" })).toEqual([]);
  });

  it("returns null when the order list cannot be read", async () => {
    mockShop({ ordersReadable: false });
    expect(await findNewOrders(createSession(), { known: [], since: "2026-12-14" })).toBeNull();
  });
});

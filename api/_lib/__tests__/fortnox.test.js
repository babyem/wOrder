import { afterEach, describe, expect, it, vi } from "vitest";
import { createVoucherOnce, zNumberOf } from "../fortnox.js";

const voucher = {
  VoucherSeries: "F",
  TransactionDate: "2026-10-25",
  Description: "Woso Emporia 464",
  VoucherRows: [{ Account: 1580, Debit: 100, Credit: 0 }, { Account: 3002, Debit: 0, Credit: 100 }],
};

function mockFortnox(existing) {
  const posts = [];
  vi.stubGlobal("fetch", vi.fn(async (url, opts = {}) => {
    let body;
    if (opts.method === "POST") {
      posts.push(url);
      body = { Voucher: { VoucherSeries: "F", VoucherNumber: 900 } };
    } else if (url.includes("/sublist/")) {
      body = { Vouchers: existing.map(({ VoucherRows, ...v }) => v) };
    } else {
      body = { Voucher: existing.find(v => url.includes(`/F/${v.VoucherNumber}?`)) };
    }
    return new Response(JSON.stringify(body), { status: 200 });
  }));
  return posts;
}

const stored = (over) => ({ ...voucher, VoucherNumber: 12, ...over });

afterEach(() => vi.unstubAllGlobals());

describe("createVoucherOnce", () => {
  it("books when Fortnox has nothing for the day", async () => {
    const posts = mockFortnox([]);
    expect(await createVoucherOnce("t", voucher)).toEqual({ number: "F900", existed: false });
    expect(posts).toHaveLength(1);
  });

  it("skips a hand-uploaded voucher with identical rows", async () => {
    const posts = mockFortnox([stored({ Description: "Manuell import" })]);
    expect(await createVoucherOnce("t", voucher)).toEqual({ number: "F12", existed: true });
    expect(posts).toHaveLength(0);
  });

  it("books when another shop's voucher differs", async () => {
    mockFortnox([stored({ Description: "IZAKAI 12", VoucherRows: [{ Account: 1580, Debit: 55, Credit: 0 }] })]);
    expect((await createVoucherOnce("t", voucher)).existed).toBe(false);
  });

  it("does not match the same voucher twice in one run", async () => {
    mockFortnox([stored({ Description: "Manuell import" })]);
    const claimed = new Set();
    await createVoucherOnce("t", voucher, claimed);
    expect((await createVoucherOnce("t", voucher, claimed)).existed).toBe(false);
  });

  it("does not book when the lookup fails", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("down", { status: 500 })));
    await expect(createVoucherOnce("t", voucher)).rejects.toThrow("dubblettkontroll");
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});

describe("zNumberOf", () => {
  it("reads the trailing number but not a date", () => {
    expect(zNumberOf("Woso Emporia 464")).toBe("464");
    expect(zNumberOf("Kassa 1 2026-10-25")).toBe(null);
  });
});

import { afterEach, describe, expect, it } from "vitest";
import { setLang } from "../../i18n";
import { sentence, stuckReason, tryWords } from "./sentences";

describe("steps as plain sentences", () => {
  afterEach(() => setLang("en"));

  it("says Walaa's own steps in words, and keeps the ones someone wrote", () => {
    expect(sentence("Open https://www.shop.example/orders?x=1")).toBe("Open shop.example");
    expect(sentence("Click “Send”")).toBe("Click “Send”");
    expect(sentence("Check the order number")).toBe("Check the order number");
    setLang("ar");
    expect(sentence("Click “Send”")).toBe("اضغط «Send»");
    expect(sentence("Type into “الاسم”")).toBe("اكتب في «الاسم»");
  });

  it("explains why a test got stuck", () => {
    const fill = { action: "fill", label: "Phone", description: "Type into “Phone”" };
    expect(stuckReason(fill, "not-found", null)).toBe("I couldn't find “Phone” on the page.");
    expect(stuckReason(fill, "no-effect", null)).toBe("I typed in “Phone”, but the box didn't keep it.");
    expect(stuckReason({ ...fill, action: "click" }, "no-effect", null)).toBe(
      "The page didn't move on, as it did when you showed me.",
    );
    expect(stuckReason(fill, "failed", null)).toBe("Something went wrong on this step.");
  });

  it("words the test after what the task works on", () => {
    expect(tryWords({ customer: { label: "Customer" } })).toBe("Try it on one client");
    expect(tryWords({ v: { label: "رقم الطلب" } })).toBe("Try it on one order");
    expect(tryWords({})).toBe("Try it once");
  });
});

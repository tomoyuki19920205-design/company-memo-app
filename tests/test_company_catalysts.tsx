import React from "react";
import test from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import { CatalystRows, type Catalyst } from "../components/CompanyCatalysts";

const row: Catalyst = {
    event_key: "plant", timing: "2027年上期", stage: "計画", title: "新工場",
    note: "計画中", basis: "年換算・会社公表", impact: "＋3億円",
    rationale: "増産効果", review_after: "2027-06-30", checked_on: "2026-12-27",
    source_label: "IR", source_url: "https://example.org", more_url: null, more_label: null
};
function render(rows: Catalyst[], today = "2027-06-30") {
    return renderToStaticMarkup(<CatalystRows rows={rows} today={today}/>);
}
test("empty company has no placeholder or fabricated zero", () => {
    assert.equal(render([]), "");
    const html = render([{ ...row, impact: null, basis: "金額未定" }]);
    assert.match(html, /金額未定/);
    assert.doesNotMatch(html, /億円/);
});
test("dates are inclusive, estimates expire, evidence remains", () => {
    assert.match(render([row]), /＋3億円/);
    const expired = render([row], "2027-07-01");
    assert.match(expired, /要確認/);
    assert.match(expired, /https:\/\/example.org/);
    assert.doesNotMatch(expired, /＋3億円/);
});
test("source links reject unsafe schemes and company text stays plain", () => {
    const html = render([{ ...row, title: "<img>", source_url: "javascript:alert(1)" }]);
    assert.match(html, /&lt;img&gt;/);
    assert.doesNotMatch(html, /javascript:|<img>/);
});

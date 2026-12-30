import test from "node:test";
import assert from "node:assert/strict";
import { rangeAsTsv } from "../lib/pl-selection";
import { parseTsvClipboard } from "../lib/tsv-parser";

test("reversed PL selections serialize in grid order and round-trip multiline cells", () => {
    const values = [['a\tb', 'a"b'], ["0", "a\nb"]];
    const copied = rangeAsTsv({
        tableId: "memo_kpi", startRow: 1, startColIdx: 3, endRow: 0, endColIdx: 2,
    }, (table, row, col) => {
        assert.equal(table, "memo_kpi");
        return values[row][col - 2];
    });
    assert.deepEqual(parseTsvClipboard(copied), values);
    assert.equal(rangeAsTsv(null, () => assert.fail()), "");
});

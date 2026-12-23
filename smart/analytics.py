#!/usr/bin/env python3
"""Generate transparent, data-backed inventory estimates from JSON on stdin."""

import json
import math
import sys


def build_insights(payload):
    products = payload.get("products", [])
    if not isinstance(products, list):
        raise ValueError("products must be a list")

    ranked = []
    stock_risks = []
    for product in products:
        sold = max(0, int(product.get("units_sold_90d", 0)))
        quantity = max(0, int(product.get("quantity", 0)))
        reorder_level = max(0, int(product.get("reorder_level", 0)))
        daily_demand = sold / 90
        days_remaining = quantity / daily_demand if daily_demand > 0 else None
        target_stock = max(reorder_level + 1, math.ceil(daily_demand * 30))
        reorder_quantity = max(0, target_stock - quantity)

        row = {
            "product_id": int(product["id"]),
            "name": str(product["name"]),
            "units_sold_90d": sold,
            "estimated_days_until_stockout": round(days_remaining, 1) if days_remaining is not None else None,
            "suggested_reorder_quantity": reorder_quantity,
        }
        ranked.append(row)
        if daily_demand > 0 and days_remaining is not None and days_remaining <= 21:
            stock_risks.append(row)

    ranked.sort(key=lambda item: (-item["units_sold_90d"], item["name"]))
    stock_risks.sort(key=lambda item: (
        item["estimated_days_until_stockout"],
        item["name"],
    ))
    return {
        "top_products": [item for item in ranked if item["units_sold_90d"] > 0][:5],
        "stock_risks": stock_risks[:10],
        "disclaimer": "تقديرات تقريبية مبنية على مبيعات آخر 90 يومًا؛ لا تمثل ضمانًا للطلب المستقبلي.",
    }


def main():
    payload = json.load(sys.stdin)
    print(json.dumps(build_insights(payload), ensure_ascii=False))


if __name__ == "__main__":
    try:
        main()
    except (ValueError, KeyError, TypeError, json.JSONDecodeError) as error:
        print(str(error), file=sys.stderr)
        sys.exit(2)

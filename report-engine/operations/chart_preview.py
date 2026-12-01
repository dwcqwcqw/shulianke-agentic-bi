"""Superset previews for already authorized, in-memory report data."""

from superset.mcp_service.chart.preview_utils import _generate_vega_lite_preview_from_data


SHAPES = {
    "ranked": {"label", "value"},
    "donut": {"label", "value"},
    "funnel": {"label", "value"},
    "grouped": {"label", "value", "series"},
    "bubble": {"label", "x", "value", "size"},
    "waterfall": {"label", "value", "start", "end", "series"},
}


def advanced_preview(kind, rows, axes):
    keys = SHAPES[kind]
    if any(set(row) != keys or not isinstance(row["label"], str)
           or "series" in keys and not isinstance(row["series"], str)
           or any(type(row[key]) not in (int, float) for key in keys - {"label", "series"})
           for row in rows):
        raise ValueError("Invalid chart fields")
    if kind in ("donut", "funnel") and (any(row["value"] < 0 for row in rows)
                                      or not any(row["value"] > 0 for row in rows)):
        raise ValueError("A share or funnel preview needs nonnegative values")
    if kind == "funnel" and any(left["value"] < right["value"] for left, right in zip(rows, rows[1:])):
        raise ValueError("Funnel stages must be ordered and nonincreasing")
    if kind == "bubble" and any(row["size"] < 0 for row in rows):
        raise ValueError("Point sizes must be nonnegative")

    preview = _generate_vega_lite_preview_from_data(
        rows, {"viz_type": "bar", "x_axis": "label", "metrics": ["value"]},
    ).specification
    preview.pop("selection", None)
    label = {"field": "label", "type": "nominal", "title": axes.get("dimension"), "sort": None}
    value = {"field": "value", "type": "quantitative", "title": axes.get("metric")}
    series = {"field": "series", "type": "nominal", "title": None}
    encoding = {"x": label, "y": value}
    mark = "bar"
    if kind == "ranked":
        encoding = {"x": value, "y": {**label, "sort": "-x"}}
    elif kind == "donut":
        mark = {"type": "arc", "innerRadius": 65, "outerRadius": 103}
        encoding = {"theta": value, "color": {**label, "legend": {"orient": "right"}}}
    elif kind == "funnel":
        encoding = {"x": {**value, "stack": "center", "axis": None}, "y": label,
                    "color": {**label, "legend": None},
                    "tooltip": [label, value]}
        mark = {"type": "bar", "cornerRadius": 4, "height": 40}
    elif kind == "grouped":
        encoding.update(xOffset={"field": "series"}, color=series)
    elif kind == "bubble":
        mark = {"type": "circle", "opacity": 0.72}
        encoding = {"x": {"field": "x", "type": "quantitative", "title": axes.get("horizontal")},
                    "y": value, "color": {**label, "legend": {"orient": "right"}},
                    "size": {"field": "size", "type": "quantitative", "title": axes.get("size"), "scale": {"range": [60, 460]}},
                    "tooltip": [label, {"field": "x", "title": axes.get("horizontal")}, value,
                                {"field": "size", "title": axes.get("size")}]}
    elif kind == "waterfall":
        encoding = {"x": label, "y": {"field": "start", "type": "quantitative", "title": axes.get("metric")},
                    "y2": {"field": "end"}, "color": series, "tooltip": [label, value]}
    preview.update(mark=mark, encoding=encoding)
    return preview

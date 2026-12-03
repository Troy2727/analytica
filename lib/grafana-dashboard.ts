// An importable Grafana dashboard that reads the read-only stats API through
// the Infinity data source. Grafana asks on import which Infinity data source to
// use (the `DS_ANALYTICA` input); that data source holds the API key as a Bearer
// token, so the file itself never contains a key.

export const INFINITY_PLUGIN = "yesoreyeram-infinity-datasource";
export const DASHBOARD_FILE = "analytica-grafana-dashboard.json";

// Grafana fills these in from its time picker and the `site` dropdown.
const RANGE = "from=${__from}&to=${__to}";
const SITE = "${site}";

/** The URLs to paste into an Infinity query (Backend parser, empty root selector). */
export function grafanaUrls(origin: string) {
  return {
    report: `${origin}/api/v1/grafana/report?${RANGE}`,
    timeseries: `${origin}/api/v1/sites/${SITE}/timeseries?${RANGE}`,
    sites: `${origin}/api/v1/sites`,
  };
}

type Column = { selector: string; text: string; type: "string" | "number" | "timestamp" };
const DS = { type: INFINITY_PLUGIN, uid: "${DS_ANALYTICA}" };

function infinity(url: string, columns: Column[], rootSelector = "") {
  return {
    type: "json",
    source: "url",
    parser: "backend",
    format: "table",
    url,
    url_options: { method: "GET", data: "" },
    root_selector: rootSelector,
    columns,
    filters: [],
  };
}

const REPORT_COLUMNS: Column[] = [
  { selector: "site", text: "Site", type: "string" },
  { selector: "visitors", text: "Visitors", type: "number" },
  { selector: "page_views", text: "Page views", type: "number" },
  { selector: "change_percent", text: "Change", type: "number" },
  { selector: "uptime_percent", text: "Uptime", type: "number" },
  { selector: "js_errors", text: "JS errors", type: "number" },
  { selector: "lcp_p75_ms", text: "LCP (p75)", type: "number" },
  { selector: "share_percent", text: "Share of views", type: "number" },
];

const unit = (name: string, value: string) => ({ matcher: { id: "byName", options: name }, properties: [{ id: "unit", value }] });

const TABLE_ID = 1;

/** A stat tile that reduces one column of the table panel's answer (no extra request). */
function tile(id: number, x: number, title: string, column: string, calc: "sum" | "mean", unitName = "short") {
  return {
    id,
    type: "stat",
    title,
    gridPos: { x, y: 0, w: 6, h: 4 },
    datasource: { type: "datasource", uid: "-- Dashboard --" },
    targets: [{ refId: "A", panelId: TABLE_ID, datasource: { type: "datasource", uid: "-- Dashboard --" } }],
    fieldConfig: { defaults: { unit: unitName, decimals: calc === "mean" ? 2 : 0, color: { mode: "fixed", fixedColor: "blue" } }, overrides: [] },
    options: {
      reduceOptions: { calcs: [calc], fields: `/^${column}$/`, values: false },
      colorMode: "value",
      graphMode: "none",
      textMode: "value",
    },
  };
}

export function grafanaDashboard(origin: string) {
  const urls = grafanaUrls(origin);
  return {
    __inputs: [
      {
        name: "DS_ANALYTICA",
        label: "Analytica (Infinity)",
        description: "Pick the Infinity data source that holds your Analytica API key",
        type: "datasource",
        pluginId: INFINITY_PLUGIN,
        pluginName: "Infinity",
      },
    ],
    __requires: [{ type: "datasource", id: INFINITY_PLUGIN, name: "Infinity", version: "2.0.0" }],
    title: "Analytica",
    uid: "analytica-sites",
    tags: ["analytica"],
    editable: true,
    schemaVersion: 39,
    time: { from: "now-7d", to: "now" },
    refresh: "",
    templating: {
      list: [
        {
          name: "site",
          label: "Site",
          type: "query",
          datasource: DS,
          query: {
            refId: "site",
            queryType: "infinity",
            query: "",
            infinityQuery: { refId: "site", ...infinity(urls.sites, [{ selector: "domain", text: "domain", type: "string" }], "sites") },
          },
          refresh: 1,
          sort: 0,
        },
      ],
    },
    panels: [
      tile(2, 0, "Visitors", "Visitors", "sum"),
      tile(3, 6, "Page views", "Page views", "sum"),
      tile(4, 12, "Uptime", "Uptime", "mean", "percent"),
      tile(5, 18, "JS errors", "JS errors", "sum"),
      {
        id: TABLE_ID,
        type: "table",
        title: "Compare sites",
        description: "Every site on your account over the selected time range. Change compares with the range of the same length before it.",
        gridPos: { x: 0, y: 4, w: 24, h: 9 },
        datasource: DS,
        targets: [{ refId: "A", datasource: DS, ...infinity(urls.report, REPORT_COLUMNS) }],
        // Infinity's backend parser returns columns in name order; put them back in ours.
        transformations: [{ id: "organize", options: { indexByName: Object.fromEntries(REPORT_COLUMNS.map((c, i) => [c.text, i])) } }],
        fieldConfig: {
          defaults: {},
          overrides: [
            unit("Change", "percent"),
            unit("Uptime", "percent"),
            unit("LCP (p75)", "ms"),
            {
              matcher: { id: "byName", options: "Share of views" },
              properties: [
                { id: "unit", value: "percent" },
                { id: "min", value: 0 },
                { id: "max", value: 100 },
                { id: "custom.cellOptions", value: { type: "gauge", mode: "basic" } },
                { id: "color", value: { mode: "fixed", fixedColor: "green" } },
              ],
            },
          ],
        },
        options: { showHeader: true, sortBy: [{ displayName: "Page views", desc: true }] },
      },
      {
        id: 6,
        type: "timeseries",
        title: "Page views over time — $site",
        gridPos: { x: 0, y: 13, w: 24, h: 9 },
        datasource: DS,
        targets: [
          {
            refId: "A",
            datasource: DS,
            ...infinity(urls.timeseries, [
              { selector: "time", text: "Time", type: "timestamp" },
              { selector: "page_views", text: "Page views", type: "number" },
              { selector: "visitors", text: "Visitors", type: "number" },
            ]),
          },
        ],
        fieldConfig: {
          defaults: { custom: { drawStyle: "line", fillOpacity: 15, lineWidth: 2 } },
          overrides: [
            { matcher: { id: "byName", options: "Page views" }, properties: [{ id: "color", value: { mode: "fixed", fixedColor: "blue" } }] },
            { matcher: { id: "byName", options: "Visitors" }, properties: [{ id: "color", value: { mode: "fixed", fixedColor: "green" } }] },
          ],
        },
        options: { legend: { displayMode: "list", placement: "bottom" }, tooltip: { mode: "multi" } },
      },
    ],
  };
}

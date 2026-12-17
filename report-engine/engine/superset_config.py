from hmac import compare_digest, digest
import base64
from copy import deepcopy
import hashlib
import hmac
from io import BytesIO
import json
from math import isfinite
import os
import re
import time
from html import escape
from pathlib import Path
from urllib.parse import urlencode

from superset import config as defaults
from operations.native_editor import PREFIX as EDITOR_PREFIX, ExploreMount, enable_native_editor

root = Path(__file__).resolve().parent
from urllib.parse import urlsplit

def embedding_origin(value):
    parsed = urlsplit(value)
    if parsed.scheme != "https" or not parsed.hostname or parsed.username or parsed.password:
        raise ValueError("DATA_STUDIO_PUBLIC_ORIGIN must be an HTTPS origin")
    if parsed.path not in ("", "/") or parsed.query or parsed.fragment:
        raise ValueError("DATA_STUDIO_PUBLIC_ORIGIN must not contain a path or query")
    return f"https://{parsed.netloc}"

SECRET_KEY = os.environ["SUPERSET_SECRET_KEY"]
SQLALCHEMY_DATABASE_URI = os.environ.get("SUPERSET_DATABASE_URI", "sqlite:////var/lib/shulianke-superset/metadata.sqlite")
SUPERSET_WEBSERVER_ADDRESS = "http://127.0.0.1:8896"
ENABLE_PROXY_FIX = True
WORKSPACE_ORIGIN = embedding_origin(os.environ["DATA_STUDIO_PUBLIC_ORIGIN"])
MCP_AUTH_ENABLED = True
MCP_JWT_ALGORITHM = "HS256"
MCP_JWT_SECRET = os.environ["SUPERSET_MCP_JWT_SECRET"]
MCP_JWT_ISSUER = "shulianke-studio"
MCP_JWT_AUDIENCE = "shulianke-superset"
WEBDRIVER_BASEURL = SUPERSET_WEBSERVER_ADDRESS + "/"
WEBDRIVER_BASEURL_USER_FRIENDLY = WEBDRIVER_BASEURL
MCP_DEV_USERNAME = "codex_superset"
MCP_RBAC_ENABLED = True
APP_NAME = "书链客Agentic BI"
APP_ICON = "/yunti-explore/mark.svg"
FAVICONS = [{"href": APP_ICON}]
LOGO_TOOLTIP = APP_NAME

def yunti_theme(theme):
    themed = deepcopy(theme or {"token": {}})
    themed.setdefault("token", {}).update({
        "brandAppName": APP_NAME,
        "brandLogoAlt": APP_NAME,
        "brandLogoUrl": APP_ICON,
        "brandLogoHeight": "26px",
        "brandSpinnerUrl": APP_ICON,
        "brandSpinnerSvg": None,
    })
    return themed

THEME_DEFAULT = yunti_theme(defaults.THEME_DEFAULT)
THEME_DARK = yunti_theme(defaults.THEME_DARK)

def yunti_navigation(bootstrap):
    from flask import g, has_request_context, request

    menu = deepcopy(bootstrap["menu_data"])
    menu["brand"].update({"icon": APP_ICON, "alt": APP_NAME, "tooltip": APP_NAME, "text": APP_NAME})
    menu["navbar_right"]["show_watermark"] = False
    if has_request_context() and request.script_root.startswith(EDITOR_PREFIX):
        menu["brand"]["icon"] = request.script_root + APP_ICON
        read_only = getattr(g, "bookln_explore", {}).get("readOnly")
        return {"menu_data": menu, "application_root": request.script_root,
                "static_assets_prefix": "" if read_only else request.script_root}
    return {"menu_data": menu}

COMMON_BOOTSTRAP_OVERRIDES_FUNC = yunti_navigation
BABEL_DEFAULT_LOCALE = "zh"
LANGUAGES = {"zh": {"flag": "cn", "name": "简体中文"}}
FEATURE_FLAGS = {
    "DASHBOARD_RBAC": True,
    "ENABLE_TEMPLATE_PROCESSING": True,
}
# These plugins add controls to a chart. They are not standalone visualizations.
VIZ_TYPE_DENYLIST = [
    *defaults.VIZ_TYPE_DENYLIST,
    "chart_customization_deckgl_layer_visibility",
    "chart_customization_timecolumn",
    "chart_customization_timegrain",
    "chart_customization_dynamic_groupby",
]
PUBLIC_ROLE_LIKE = "Gamma"
MCP_TOOL_SEARCH_CONFIG = {"enabled": False}
OPERATIONS_DASHBOARDS = {
    f"/superset/dashboard/yunti-ops-{team}{section}/": f"yunti-ops-{team}{section}"
    for team in ("", "bawan")
    for section in ("overview", "traffic", "funnel", "payment", "settlement")
}


class YuntiExploreEmbedding:
    """Allow the local BI workspace to frame its Explore and demo dashboards."""

    def __init__(self, app):
        self.app = app

    def __call__(self, environ, start_response):
        pages = {
            "/explore", "/explore/", "/superset/explore/", "/chart/list/",
            "/yunti-explore/session/",
        } | OPERATIONS_DASHBOARDS.keys()
        if environ.get("PATH_INFO") not in pages:
            return self.app(environ, start_response)

        def set_editor_headers(status, headers, exc_info=None):
            updated = []
            for name, value in headers:
                lower = name.lower()
                if lower == "x-frame-options":
                    continue
                if lower == "content-security-policy":
                    directives = [
                        item.strip()
                        for item in value.split(";")
                        if item.strip() and item.strip().split()[0].lower() != "frame-ancestors"
                    ]
                    directives.append(
                        f"frame-ancestors 'self' {WORKSPACE_ORIGIN}"
                    )
                    value = "; ".join(directives)
                updated.append((name, value))
            if not any(name.lower() == "content-security-policy" for name, _ in headers):
                return start_response(status, headers, exc_info)
            return start_response(status, updated, exc_info)

        return self.app(environ, set_editor_headers)


REPORT_GATEWAY_KEY = digest(MCP_JWT_SECRET.encode(), b"shulianke-report-gateway-v1", "sha256").hex()
REPORT_PRIVATE = os.environ.get("DATA_STUDIO_REPORT_PRIVATE", "1") == "1"


class RequireReportGateway:
    def __init__(self, app):
        self.app = app

    def __call__(self, environ, start_response):
        path = environ.get("PATH_INFO", "")
        supplied = environ.get("HTTP_X_SHULIANKE_REPORT_GATEWAY", "").encode()
        scoped = (path in {"/shulianke/scoped-metrics", "/shulianke/scoped-chart", "/shulianke/production-value",
                           "/shulianke/merchant-products",
                           "/shulianke/explore-session", "/shulianke/explore-state"}
                  or path.startswith(EDITOR_PREFIX + "/")
                  or environ.get("SCRIPT_NAME", "").startswith(EDITOR_PREFIX))
        if path != "/health" and (REPORT_PRIVATE or scoped) and not compare_digest(supplied, REPORT_GATEWAY_KEY.encode()):
            start_response("403 Forbidden", [("Content-Type", "text/plain"), ("Cache-Control", "no-store")])
            return [b"Forbidden"]
        return self.app(environ, start_response)


ADDITIONAL_MIDDLEWARE = [RequireReportGateway, YuntiExploreEmbedding, ExploreMount]



def install_operations_filter_controls(app):
    from flask import request, send_file
    from superset import db
    from superset.models.dashboard import Dashboard

    # Load customized filter controls only on the fixed reports.
    assets = Path(app.static_folder) / "assets"
    try:
        manifest = json.loads((assets / "manifest.json").read_text())
        spa_scripts = manifest["entrypoints"]["spa"]["js"]
        spa_url = next(url for url in spa_scripts if "/spa." in url)
        spa_code = (assets / spa_url.rsplit("/", 1)[-1]).read_text()
        chunk_match = re.search(r'8937===e\?"([a-f0-9]{20}\.chunk\.js)"', spa_code)
        if not chunk_match:
            raise ValueError("Could not find the native date control chunk")
        chunk_name = chunk_match[1]
        chunk_code = (assets / chunk_name).read_text()
        hook = "function K(e){var t;let{name:n,onChange:s"
        if chunk_code.count(hook) != 1:
            raise ValueError("Unexpected native date control")
        filter_match = re.search(r'7606===e\?"([a-f0-9]{20}\.chunk\.js)"', spa_code)
        if not filter_match:
            raise ValueError("Could not find the native time filter plugin")
        filter_chunk = filter_match[1]
        filter_code = (assets / filter_chunk).read_text()
        time_filter_hook = 'w=null!=$?$:d.Ay,y=(0,n.useCallback)(e=>{let r=e&&e!==a.WC;'
        if filter_code.count(time_filter_hook) != 1 or filter_code.count('},[t]);return(0,n.useEffect)') != 1:
            raise ValueError("Unexpected native time filter plugin")
    except (OSError, ValueError, KeyError, StopIteration):
        app.logger.warning("The operations date control could not match the installed Superset build")
        return

    override = (
        'function K(e){const operationControl=e.name==="NATIVE_FILTER-ops-team"?globalThis.yuntiTeamControl:'
        'e.name==="NATIVE_FILTER-ops-visit_date"?'
        '(globalThis.yuntiFinanceDateControl??globalThis.yuntiOperationsDateControl):'
        '["NATIVE_FILTER-ops-overview_date","NATIVE_FILTER-ops-value_date"].includes(e.name)?globalThis.yuntiOverviewDateControl:'
        'e.name==="NATIVE_FILTER-ops-observation_days"?globalThis.yuntiOperationsObservationControl:null;'
        'if(operationControl)return(0,a.Y)(operationControl,{react:l,jsx:a.Y,popover:C.A,control:e});'
        'var t;let{name:n,onChange:s'
    )
    patched_chunk = chunk_code.replace(hook, override).encode()
    new_chunk = hashlib.sha256(patched_chunk).hexdigest()[:20] + ".chunk.js"

    def serve_script(content, filename):
        return send_file(BytesIO(content), mimetype="application/javascript",
                         download_name=filename, max_age=31536000)

    patched_filter = filter_code.replace(
        time_filter_hook,
        'w=null!=$?$:d.Ay,isObservation=e.formData?.nativeFilterId==="NATIVE_FILTER-ops-observation_days",'
        'isOverviewDate=["NATIVE_FILTER-ops-overview_date","NATIVE_FILTER-ops-value_date"].includes(e.formData?.nativeFilterId),'
        'isFinanceDate=e.formData?.nativeFilterId==="NATIVE_FILTER-ops-visit_date"&&!!globalThis.yuntiFinanceDateMask,'
        'isTeam=e.formData?.nativeFilterId==="NATIVE_FILTER-ops-team"&&!!globalThis.yuntiTeamMask,'
        'y=(0,n.useCallback)(e=>{if(isTeam){t(globalThis.yuntiTeamMask(e));return}'
        'if(isFinanceDate){t(globalThis.yuntiFinanceDateMask(e));return}'
        'if(isOverviewDate&&globalThis.yuntiOverviewDateMask){'
        't(globalThis.yuntiOverviewDateMask(e));return}if(isObservation){'
        'const days=Number(e),valid=Number.isSafeInteger(days)&&days>0;'
        't({extraFormData:valid?{filters:[{col:"observation_days",op:"IN",val:[days]}]}:{},'
        'filterState:{value:valid?String(days):"0"}});return}'
        'let r=e&&e!==a.WC;',
    ).replace('},[t]);return(0,n.useEffect)', '},[t,isTeam,isObservation,isOverviewDate,isFinanceDate]);return(0,n.useEffect)').encode()
    operations_filter_name = hashlib.sha256(patched_filter).hexdigest()[:20] + ".chunk.js"

    @app.get("/static/assets/" + operations_filter_name)
    def operations_time_filter_chunk():
        return serve_script(patched_filter, operations_filter_name)

    spa_code = spa_code.replace(filter_chunk, operations_filter_name)

    # Keep the lead catalog in sync with the current parent draft even if option queries return out of order.
    try:
        select_match = re.search(r'2104===e\?"([a-f0-9]{20}\.chunk\.js)"', spa_code)
        if not select_match:
            raise ValueError("Could not find the native select filter plugin")
        select_chunk = select_match[1]
        lead_select_code = (assets / select_chunk).read_text()
        select_data = 'coltypeMap:t,data:l,filterState:d,formData:f,'
        select_form = 'onClearAllComplete:L}=e,{enableEmptyFilter:V'
        if lead_select_code.count(select_data) != 1 or lead_select_code.count(select_form) != 1:
            raise ValueError("Unexpected native select filter plugin")
        lead_select_code = lead_select_code.replace(select_data, select_data.replace('data:l', 'data:yuntiRows')).replace(
            select_form, 'onClearAllComplete:L}=e,'
            'l=(0,n.useMemo)(()=>globalThis.yuntiOperationsLeadProductRows?.(f,yuntiRows)??yuntiRows,[f,yuntiRows]),'
            '{enableEmptyFilter:V',
        ).encode()
        lead_select_name = hashlib.sha256(lead_select_code).hexdigest()[:20] + ".chunk.js"

        @app.get("/static/assets/" + lead_select_name)
        def operations_lead_product_chunk():
            return serve_script(lead_select_code, lead_select_name)

        spa_code = spa_code.replace(select_chunk, lead_select_name)
    except (OSError, ValueError):
        app.logger.warning("The operations lead product control could not match the installed Superset build")

    # Reconcile the dependent filter in the same draft update as its parent.
    draft_hook = (
        'r[e.id]=uy({},f,{filterState:uy({},f.filterState,{validateStatus:p&&v?"error":void 0})})'
        '})},[m,c,D,E,s]);'
    )
    filter_change_hook = 'let M=(0,f.useCallback)((e,t)=>{c(r=>{'
    draft_script = ""
    try:
        dashboard_match = re.search(r'5026===e\?"([a-f0-9]{20}\.chunk\.js)"', spa_code)
        if not dashboard_match:
            raise ValueError("Could not find the native dashboard chunk")
        dashboard_chunk = dashboard_match[1]
        dashboard_code = (assets / dashboard_chunk).read_text()
        apply_hook = 'U=(0,f.useCallback)(()=>{if(m((0,tv.logEvent)(e$.c1,{})),v(1),Object.entries(l)'
        if dashboard_code.count(apply_hook) == 1 and 'tq=r(58561),tH=r.n(tq)' in dashboard_code:
            dashboard_code = dashboard_code.replace(
                apply_hook, apply_hook.replace('()=>{', '()=>{if(globalThis.yuntiApplyTeam?.(l,w,tH()))return;'),
            ).replace('},[l,m,L,$,u,T,p])', '},[l,m,L,$,u,T,p,w])')
        else:
            app.logger.warning("The team Apply handler could not match the installed Superset build")
        if dashboard_code.count(draft_hook) != 1 or dashboard_code.count(filter_change_hook) != 1:
            raise ValueError("Unexpected native filter draft update")
        draft_override = (
            'if(e.id==="NATIVE_FILTER-ops-grade"&&w["NATIVE_FILTER-ops-subject"]&&globalThis.yuntiOperationsSyncSubjects){'
            'const subjectId="NATIVE_FILTER-ops-subject";'
            'globalThis.yuntiOperationsSyncSubjects(w[subjectId]?.controlValues?.gradeSubjects,'
            'r[subjectId],r[e.id]?.filterState?.value,g);'
            'r[subjectId]=globalThis.yuntiOperationsNormalizeFullSelection?.(w[subjectId],r[subjectId])??r[subjectId]}'
            'if(e.id==="NATIVE_FILTER-ops-business_unit")'
            'globalThis.yuntiOperationsSyncCommerce?.(w,r,r[e.id]?.filterState?.value,g);'
            'if(e.id==="NATIVE_FILTER-ops-merchant")'
            'globalThis.yuntiOperationsSyncLeadProducts?.(w,r,r[e.id]?.filterState?.value,g);'
        )
        dashboard_code = dashboard_code.replace(
            draft_hook, draft_override + draft_hook.replace("[m,c,D,E,s]", "[m,c,D,E,s,w]")
        ).replace(
            filter_change_hook,
            'let M=(0,f.useCallback)((e,mask)=>{c(r=>{let t=globalThis.yuntiOperationsNormalizeFullSelection?.(e,mask,r)??mask;',
        )
        title_hook = '"data-test":"slice-header",ref:U,'
        metric_help_hook = 'children:e}):void 0})})}),!!Object.values(l).length'
        if dashboard_code.count(title_hook) == dashboard_code.count(metric_help_hook) == 1:
            dashboard_code = dashboard_code.replace(
                title_hook,
                'className:M.operations_metric_note&&M.viz_type==="big_number_total"?"ops-kpi-header":void 0,'
                '"data-ops-viz":M.viz_type,' + title_hook,
            ).replace(
                metric_help_hook,
                'children:e}):void 0})})}),'
                'M.operations_metric_note&&(0,d.Y)(H.m,{title:M.operations_metric_note,'
                'placement:"bottomLeft",trigger:["hover","focus","click"],'
                'overlayClassName:"ops-kpi-tooltip",children:(0,d.Y)("button",{type:"button",'
                'className:"ops-kpi-help","aria-label":x+"的计算口径",'
                'children:(0,d.Y)(E.F.InfoCircleOutlined,{"aria-hidden":true})})}),'
                '!!Object.values(l).length',
            )
        else:
            app.logger.warning("The operations metric tooltips could not match the installed Superset build")
        controls_hook = 'className:"header-controls",children:!s&&(0,d.FD)(d.FK,{children:['
        header_hook = 'let K=o_.get("dashboard.slice.header")'
        if dashboard_code.count(controls_hook) == dashboard_code.count(header_hook) == 1:
            dashboard_code = dashboard_code.replace(
                header_hook, 'x=globalThis.yuntiUsePeriodTitle?.(f,M,x)??x;' + header_hook,
            ).replace(
                controls_hook, controls_hook +
                'globalThis.yuntiPeriodControl&&["income","per_fan","traffic","sales","channel_rank","journey"].includes(M.operations_value_plot)&&'
                '(0,d.Y)(globalThis.yuntiPeriodControl,{react:f,jsx:d.Y,plot:M.operations_value_plot,title:x}),'
            )
        else:
            app.logger.warning("The chart period controls could not match the installed Superset build")
        patched_dashboard = dashboard_code.encode()
        operations_dashboard_name = hashlib.sha256(patched_dashboard).hexdigest()[:20] + ".chunk.js"

        @app.get("/static/assets/" + operations_dashboard_name)
        def operations_dashboard_chunk():
            return serve_script(patched_dashboard, operations_dashboard_name)

        @app.get("/yunti-operations/subject-filter.js")
        def operations_subject_script():
            return send_file(root / "yunti-operations-subject-filter.js",
                             mimetype="application/javascript", max_age=0)

        spa_code = spa_code.replace(dashboard_chunk, operations_dashboard_name)
        draft_script = "/yunti-operations/subject-filter.js"
    except (OSError, ValueError):
        app.logger.warning("The operations grade and subject filters could not match the installed Superset build")

    # Keep native queries and apply custom renderers to the flagged reports.
    cohort_table_match = re.search(r'9730===e\?"([a-f0-9]{20}\.chunk\.js)"', spa_code)
    cohort_table_hook = "function eC(e){let{timeGrain:t,height:r,width:n,data:i"
    cohort_transform_hook = "return{height:h,width:f,isRawRecords:R===tC.g.Raw,data:ec,"
    native_cell_title = 'title:"number"==typeof t?String(t):void 0,onClick:'
    native_empty_value = '[!1,"N/A"]'
    native_column_sort = 'sortType:i===y.GenericDataType.Temporal?"datetime":i===y.GenericDataType.String?"alphanumeric":"basic"'
    table_columns = 'Array.isArray(eu)&&(null==eu?void 0:eu.length)>0?eu:(null==eg?void 0:eg.passedColumns)||[]'
    heatmap_transform = "function hb(e)"
    heatmap_query = "hv({},t,{columns:i,orderby:s,post_processing:"
    heatmap_result = "return{refs:o,echartOptions:ei,width:n,height:l,formData:i}"
    heatmap_axis_order = "ea=hh(et,I,M,L,X),eo=hh(er,I,D,L,ee)"
    heatmap_tooltip_metric = "g=[F[2],u]"
    horizontal_bar_order = "let eq=ea===sb.l.Horizontal,{totalStackedValues:eK"
    value_options_hook = "return{echartOptions:l?pp(tV,l):tV,emitCrossFilters:w,formData:b,groupby:eV,height:p,labelMap:eU,selectedValues:ts"
    cohort_assets = None
    try:
        cohort_plugin_url = next(url for url in spa_scripts if "/9059." in url)
        cohort_plugin_code = (assets / cohort_plugin_url.rsplit("/", 1)[-1]).read_text()
        cohort_table_name = cohort_table_match[1] if cohort_table_match else ""
        cohort_table_code = (assets / cohort_table_name).read_text()
        plugin_hooks = (cohort_transform_hook, "columns:" + table_columns, heatmap_transform,
                        heatmap_axis_order, heatmap_tooltip_metric, horizontal_bar_order)
        table_hooks = (cohort_table_hook, native_cell_title, native_column_sort, native_empty_value)
        if (any(cohort_plugin_code.count(hook) != 1 for hook in plugin_hooks)
                or any(cohort_table_code.count(hook) != 1 for hook in table_hooks)):
            raise ValueError("Unexpected table chart assets")
        cohort_plugin = cohort_plugin_code.replace(
            cohort_transform_hook,
            "return{operationsCohort:C.operations_cohort_matrix"
            "?{outbound:globalThis.yuntiOverviewUsesOutbound?.(C),form:C}:null,"
            "operationsProfile:C.operations_profile,"
            "operationsFinanceProfit:C.operations_finance_profit,"
            "operationsProfitPeriod:C.operations_finance_profit&&globalThis.yuntiAutoPeriod?.(C),"
            + cohort_transform_hook.removeprefix("return{"),
        ).replace(
            "columns:" + table_columns,
            "columns:(" + table_columns + ").map(column=>column.key===\"grade\"&&Array.isArray(C.operations_grade_order)"
            "?{...column,operationsSortType:(left,right,id)=>"
            "yuntiCategoryRank(C.operations_grade_order,left.values[id])-"
            "yuntiCategoryRank(C.operations_grade_order,right.values[id])}:column)",
        ).replace(
            heatmap_transform,
            "function yuntiCategoryRank(order,value){const index=order.indexOf(value);"
            "return index===-1?order.length:index}" + heatmap_transform,
        ).replace(
            heatmap_axis_order,
            "yuntiXAxisOrder=e.rawFormData?.operations_x_order,"
            "ea=Array.isArray(yuntiXAxisOrder)?[...et].sort((left,right)=>"
            "yuntiCategoryRank(yuntiXAxisOrder,left)-yuntiCategoryRank(yuntiXAxisOrder,right)):hh(et,I,M,L,X),"
            "axisOrder=e.rawFormData?.operations_y_order,"
            "eo=Array.isArray(axisOrder)?[...er].sort((left,right)=>"
            "yuntiCategoryRank(axisOrder,right)-yuntiCategoryRank(axisOrder,left)):hh(er,I,D,L,ee),"
            "heatmapMetricLabel=e.rawFormData?.operations_tooltip_metric??c.verbose_map?.[F[2]]??F[2]",
        ).replace(
            heatmap_tooltip_metric,
            "g=[heatmapMetricLabel,u]",
        ).replace(
            horizontal_bar_order,
            "const axisOrder=e.rawFormData?.operations_y_order;"
            "if(Array.isArray(axisOrder))eH=[...eH].sort((left,right)=>"
            "yuntiCategoryRank(axisOrder,right[eQ])-yuntiCategoryRank(axisOrder,left[eQ]));"
            + horizontal_bar_order,
        )
        if cohort_plugin.count(value_options_hook) == 1:
            # Request daily counts alongside the rate for this heatmap only.
            # The stock heatmap only forwards divRef. Forward the optional chart
            # ref as well so a header selection redraws without a window resize.
            heatmap_match = re.search(r'1919===e\?"([a-f0-9]{20}\.chunk\.js)"', spa_code)
            heatmap_source = (assets / heatmap_match[1]).read_text() if heatmap_match else ""
            heatmap_mount = "t.A,{refs:o,height:r,width:l,echartOptions:a}"
            if (cohort_plugin.count(heatmap_query) == cohort_plugin.count(heatmap_result)
                    == heatmap_source.count(heatmap_mount) == 1):
                heatmap_chunk = heatmap_source.replace(
                    heatmap_mount, "t.A,{refs:o,ref:o?.echartRef,height:r,width:l,echartOptions:a}",
                ).encode()
                heatmap_name = hashlib.sha256(heatmap_chunk).hexdigest()[:20] + ".chunk.js"
                spa_code = spa_code.replace(heatmap_match[1], heatmap_name)

                @app.get("/static/assets/" + heatmap_name)
                def operations_heatmap_chart():
                    return serve_script(heatmap_chunk, heatmap_name)

                cohort_plugin = cohort_plugin.replace(
                    heatmap_query,
                    'e.operations_value_plot==="journey"?hv({},t,{columns:i,orderby:s,'
                    'metrics:["private_rate","added","linked_entries"],post_processing:[]}):' + heatmap_query,
                ).replace(
                    heatmap_result,
                    'if(e.rawFormData?.operations_value_plot==="journey"&&globalThis.yuntiBindPeriod)'
                    '{o.echartRef={current:null};ei=yuntiJourneyHeatmap(I,e.rawFormData,n,o);}' + heatmap_result,
                )
            else:
                app.logger.warning("The journey heatmap could not match the installed Superset build")
            value_plot = (root / "yunti-production-value.js").read_text()
            cohort_plugin = cohort_plugin.replace(
                heatmap_transform, value_plot + heatmap_transform,
            ).replace(
                value_options_hook,
                "if(e.rawFormData?.operations_value_plot){"
                "Object.assign(tV,yuntiProductionValue(tV,D,e.rawFormData,e.width,eG));}"
                + value_options_hook,
            )
        else:
            app.logger.warning("The production value charts could not match the installed Superset build")
        value_flow_hook = "return{refs:t,formData:r,width:l,height:a,echartOptions:C,onLegendStateChanged:s}"
        if cohort_plugin.count(value_flow_hook) == 1:
            cohort_plugin = cohort_plugin.replace(
                value_flow_hook,
                "if(e.rawFormData?.operations_value_flow)yuntiValueFlow(C,T);"
                + value_flow_hook,
            )
        box_options_hook = "return{formData:o,width:r,height:a,echartOptions:B,setDataMask:d,emitCrossFilters:c,labelMap:R"
        if cohort_plugin.count(box_options_hook) == 1:
            cohort_plugin = cohort_plugin.replace(
                box_options_hook,
                "if(e.rawFormData?.operations_value_box)yuntiValuePurchaseBox(B);" + box_options_hook,
            )
        funnel_hook = "function cM(e){var t;let{formData:r,height:a"
        funnel_options = "series:ee};return{formData:r,width:i,height:a,echartOptions:et"
        if cohort_plugin.count(funnel_hook) == cohort_plugin.count(funnel_options) == 1:
            render_funnel = (root / "yunti-operations-book-funnel.js").read_text()
            cohort_plugin = cohort_plugin.replace(funnel_hook, render_funnel + funnel_hook).replace(
                funnel_options, "series:ee};"
                "if(e.rawFormData?.operations_book_funnel||r.operationsBookFunnel)"
                "yuntiBookFunnel(et,i,s,globalThis.yuntiOverviewUsesOutbound?.(e.rawFormData));"
                "else if(Array.isArray(e.rawFormData?.operations_value_funnel_steps))"
                "yuntiBookFunnel(et,i,s,false,e.rawFormData.operations_value_funnel_steps,"
                "e.rawFormData.operations_value_funnel_style);"
                + funnel_options.removeprefix("series:ee};"),
            )
        else:
            app.logger.warning("The book funnel could not match the installed Superset build")
        pie_transform = "function p$(e){"
        pie_columns = "V=p_(G),U=v.map(rj.A)"
        pie_options = "series:eu};return{formData:t,width:l,height:r,echartOptions:ed"
        if all(cohort_plugin.count(hook) == 1 for hook in (pie_transform, pie_columns, pie_options)):
            fit_pie = (root / "yunti-pie-layout.js").read_text()
            cohort_plugin = cohort_plugin.replace(pie_transform, fit_pie + pie_transform).replace(
                pie_columns, "V=p_(G),U=(v=yuntiPieColumns(v,rj.A)).map(rj.A)",
            ).replace(
                pie_options, "series:eu};yuntiFitPie(ed,l,r);" + pie_options.removeprefix("series:eu};"),
            )
        else:
            app.logger.warning("The pie layout could not match the installed Superset build")
        cohort_plugin = cohort_plugin.encode()
        cohort_table = cohort_table_code.replace(
            cohort_table_hook,
            'function eC(e){const cohort=globalThis.yuntiOperationsCohortMatrix;'
            'const profile=globalThis.yuntiOperationsProfile;'
            'const financeProfit=globalThis.yuntiOperationsFinanceProfit;'
            'if(e.operationsCohort&&cohort)return(0,l.Y)(cohort,{react:o,'
            'nativeTable:yuntiNativeTable,tableProps:e,outbound:e.operationsCohort.outbound});'
            'if(e.operationsProfile&&profile)return(0,l.Y)(profile,{react:o,data:e.data,'
            'profile:e.operationsProfile,height:e.height,filters:e.filters,setDataMask:e.setDataMask});'
            'if(e.operationsFinanceProfit&&financeProfit)return(0,l.Y)(financeProfit,{react:o,'
            'nativeTable:yuntiNativeTable,tableProps:e});'
            'return(0,l.Y)(yuntiNativeTable,e)}'
            + cohort_table_hook.replace("eC(e)", "yuntiNativeTable(e)", 1),
        ).replace(
            native_cell_title,
            'title:e.operationsCellTitle?.(t,r.original)??("number"==typeof t?String(t):void 0),onClick:',
        ).replace(
            native_column_sort, "sortType:e.operationsSortType??(" + native_column_sort.removeprefix("sortType:") + ")",
        ).replace(native_empty_value, '[!1,"—"]').encode()
        plugin_name = "yunti-ops-table." + hashlib.sha256(cohort_plugin).hexdigest()[:20] + ".entry.js"
        table_name = hashlib.sha256(cohort_table).hexdigest()[:20] + ".chunk.js"
        cohort_assets = (cohort_plugin_url, plugin_name)
        spa_code = spa_code.replace(cohort_table_name, table_name)

        @app.get("/static/assets/" + plugin_name)
        def operations_cohort_plugin():
            return serve_script(cohort_plugin, plugin_name)

        @app.get("/static/assets/" + table_name)
        def operations_cohort_table():
            return serve_script(cohort_table, table_name)

        @app.get("/yunti-operations/cohort-matrix.js")
        def operations_cohort_script():
            return send_file(root / "yunti-operations-cohort.js", mimetype="application/javascript", max_age=0)

        @app.get("/yunti-operations/cohort-matrix.css")
        def operations_cohort_styles():
            return send_file(root / "yunti-operations-cohort.css", mimetype="text/css", max_age=0)

        @app.get("/yunti-operations/finance-profit.js")
        def operations_finance_profit_script():
            return send_file(root / "yunti-operations-finance-profit.js", mimetype="application/javascript", max_age=0)

        @app.get("/yunti-operations/finance-profit.css")
        def operations_finance_profit_styles():
            return send_file(root / "yunti-operations-finance-profit.css", mimetype="text/css", max_age=0)

        @app.get("/yunti-operations/profile.js")
        def operations_profile_script():
            return send_file(root / "yunti-operations-profile.js", mimetype="application/javascript", max_age=0)

        @app.get("/yunti-operations/profile.css")
        def operations_profile_styles():
            return send_file(root / "yunti-operations-profile.css", mimetype="text/css", max_age=0)

        @app.get("/yunti-operations/china-provinces.json")
        def operations_province_boundaries():
            # Use the same geographic asset as the installed province map.
            return send_file(assets / "5e0dc8e6c43759c1f5d2.geojson", mimetype="application/geo+json", max_age=86400)

    except (OSError, ValueError, StopIteration):
        app.logger.warning("The operations cohort table could not match the installed Superset build")

    patched_spa = spa_code.replace(chunk_name, new_chunk).encode()
    new_spa = "yunti-ops." + hashlib.sha256(patched_spa).hexdigest()[:20] + ".entry.js"

    @app.get("/static/assets/" + new_chunk)
    def operations_date_chunk():
        return serve_script(patched_chunk, new_chunk)

    @app.get("/static/assets/" + new_spa)
    def operations_date_spa():
        return serve_script(patched_spa, new_spa)

    # Expose the synthetic option to the open Select so it uses the native check
    # mark and keyboard behavior. Only real values enter the filter state.
    select_hooks = {
        'er="single"===P,en=!!S||V,': (
            'er="single"===P,operationsAllValue="__yunti_operations_select_all__",'
            'operationsAll=!er&&typeof(A||L)==="string"&&(A||L).startsWith("NATIVE_FILTER-ops-"),en=!!S||V,'
        ),
        'return(0,n.FD)(y.rf,{ref:eS': (
            'const operationsSelected=operationsAll?new Set((0,l.A)(ea).map(v._W)):null;'
            'const operationsChoices=operationsAll?eR.flatMap(option=>option.options??[option])'
            '.filter(option=>!option.disabled||operationsSelected.has(option.value)):[];'
            'const operationsAllChecked=operationsChoices.length>0&&'
            'operationsChoices.every(option=>operationsSelected.has(option.value));'
            'const operationsAllOption={label:"全部",value:operationsAllValue};'
            'return(0,n.FD)(y.rf,{ref:eS'
        ),
        'eM?eY:void 0),filterOption:ez,filterSort:ew': (
            'eM&&!operationsAll?eY:void 0),'
            'filterOption:operationsAll?(query,option)=>option?.value===operationsAllValue||ez(query,option):ez,'
            'filterSort:operationsAll?(left,right)=>left.value===operationsAllValue?-1:'
            'right.value===operationsAllValue?1:ew(left,right):ew'
        ),
        'onSelect:(e,t)=>{if(er){': (
            'onSelect:(e,t)=>{if(operationsAll&&(0,v._W)(e)===operationsAllValue){'
            'eo(operationsChoices.map(option=>D?{label:option.label,value:option.value}:option.value));'
            'ey();return}'
            'if(er){'
        ),
        'onDeselect:(e,t)=>{if(Array.isArray(ea)': (
            'onDeselect:(e,t)=>{if(operationsAll&&(0,v._W)(e)===operationsAllValue){'
            'eo([]);ey();return}if(Array.isArray(ea)'
        ),
        'value:ea,virtual:': (
            'value:es&&operationsAllChecked?[D?operationsAllOption:operationsAllValue,...(0,l.A)(ea)]:ea,virtual:'
        ),
        'options:ep,optionRender:': (
            'options:operationsChoices.length?[operationsAllOption,...ep]:ep,optionRender:'
        ),
        '"data-test":A||L,autoClearSearchValue:O,': (
            '"data-test":A||L,"data-ops-all-selected":operationsAllChecked?"true":void 0,autoClearSearchValue:O,'
        ),
    }
    select_url = select_asset = None
    try:
        select_url = next(url for url in spa_scripts if "/8115." in url)
        select_code = (assets / select_url.rsplit("/", 1)[-1]).read_text()
        for original, updated in select_hooks.items():
            if select_code.count(original) != 1:
                raise ValueError("Unexpected native select control")
            select_code = select_code.replace(original, updated)
        patched_select = select_code.encode()
        select_asset = "yunti-ops-select." + hashlib.sha256(patched_select).hexdigest()[:20] + ".entry.js"

        @app.get("/static/assets/" + select_asset)
        def operations_select_entry():
            return serve_script(patched_select, select_asset)
    except (OSError, ValueError, StopIteration):
        app.logger.warning("The operations select control could not match the installed Superset build")

    @app.get("/yunti-operations/date-control.js")
    def operations_date_script():
        return send_file(root / "yunti-operations-date.js", mimetype="application/javascript", max_age=0)

    @app.get("/yunti-operations/date-control.css")
    def operations_date_styles():
        return send_file(root / "yunti-operations-date.css", mimetype="text/css", max_age=0)

    @app.get("/yunti-operations/chart-loading.css")
    def operations_loading_styles():
        return send_file(root / "yunti-operations-loading.css", mimetype="text/css", max_age=0)

    @app.after_request
    def use_operations_filter_controls(response):
        slug = OPERATIONS_DASHBOARDS.get(request.path)
        if response.status_code != 200 or response.mimetype != "text/html":
            return response
        if not slug:
            embedded_chart = request.path in {"/explore", "/explore/", "/superset/explore/"} and (
                request.script_root.startswith(EDITOR_PREFIX) or request.headers.get("Sec-Fetch-Dest") == "iframe"
            )
            if embedded_chart and cohort_assets and not response.direct_passthrough:
                plugin_url, plugin_name = cohort_assets
                response.set_data(response.get_data(as_text=True).replace(
                    plugin_url, "/static/assets/" + plugin_name,
                ))
            return response
        html = response.get_data(as_text=True)
        if select_asset:
            html = html.replace(select_url, "/static/assets/" + select_asset)
            response.set_data(html)
        dashboard = db.session.query(Dashboard).filter_by(slug=slug).one_or_none()
        metadata = json.loads(dashboard.json_metadata or "{}") if dashboard else {}
        date_filter = next((item for item in metadata.get("native_filter_configuration", [])
                            if item.get("id") in {"NATIVE_FILTER-ops-visit_date", "NATIVE_FILTER-ops-overview_date",
                                                  "NATIVE_FILTER-ops-value_date"}), {})
        full_range = date_filter.get("defaultDataMask", {}).get("extraFormData", {}).get("time_range", "")
        nonce_factory = app.jinja_env.globals.get("csp_nonce")
        nonce = nonce_factory() if callable(nonce_factory) else None
        if not isinstance(full_range, str) or not re.fullmatch(r"\d{4}-\d{2}-\d{2} : \d{4}-\d{2}-\d{2}", full_range):
            return response
        if not nonce or not re.fullmatch(r"[A-Za-z0-9_-]+", nonce):
            return response
        if spa_url not in html or "<head>" not in html:
            return response
        filter_label = escape(date_filter.get("name", "归因日期"), quote=True)
        period = "month" if date_filter.get("controlValues", {}).get("operationsPeriod") == "month" else "day"
        slug = slug.replace('yunti-ops-bawan', 'yunti-ops-')
        observation_anchor = "friend" if slug == "yunti-ops-payment" else "attribution"
        finance = ' data-finance="true"' if slug == "yunti-ops-settlement" else ""
        cohort = ' data-cohort="true"' if date_filter.get("id") == "NATIVE_FILTER-ops-value_date" else ""
        control = (
            '<link rel="stylesheet" href="/yunti-operations/date-control.css">'
            '<link rel="stylesheet" href="/yunti-operations/chart-loading.css">'
            f'<script nonce="{nonce}" src="/yunti-operations/date-control.js" '
            f'data-full-range="{escape(full_range, quote=True)}" '
            f'data-filter-label="{filter_label}" data-period="{period}" '
            f'data-observation-anchor="{observation_anchor}"{finance}{cohort}></script>'
        )
        if draft_script:
            control += f'<script nonce="{nonce}" src="{draft_script}"></script>'
        if cohort_assets:
            plugin_url, plugin_name = cohort_assets
            html = html.replace(plugin_url, "/static/assets/" + plugin_name)
            component = {
                "yunti-ops-overview": "cohort-matrix",
                "yunti-ops-traffic": "profile",
                "yunti-ops-funnel": "profile",
                "yunti-ops-settlement": "finance-profit",
            }.get(slug)
            if component:
                control += (
                    f'<link rel="stylesheet" href="/yunti-operations/{component}.css">'
                    f'<script nonce="{nonce}" src="/yunti-operations/{component}.js"></script>'
                )
        response.set_data(html.replace(spa_url, "/static/assets/" + new_spa)
                          .replace("<head>", "<head>" + control, 1))
        return response


def configure_yunti_editor(app):
    from flask import abort, before_render_template, g, jsonify, redirect, request, send_file
    from flask_login import current_user, login_user
    from superset.extensions import csrf
    from superset.translations.utils import get_language_pack

    from operations.demo_data import BAWAN_NAME
    from operations.production_value import query_value_report
    from operations.scoped_metrics import MERCHANTS, query_metrics
    from operations.row_access import merchant_products
    from superset import db
    from superset.models.core import Database

    enable_native_editor(app)

    @app.get("/shulianke/merchant-products")
    def merchant_product_options():
        report_database = db.session.query(Database).filter_by(database_name="云梯经营场景（模拟数据）").one()
        with report_database.get_sqla_engine() as engine, engine.connect() as connection:
            data = merchant_products(connection.connection.driver_connection, MERCHANTS)
        return jsonify(data)

    def team_database(body):
        team = body.get("team", "shulianke")
        if team not in ("shulianke", "bawan"):
            abort(400)
        name = BAWAN_NAME if team == "bawan" else "云梯经营场景（模拟数据）"
        return db.session.query(Database).filter_by(database_name=name).one()

    @app.post("/shulianke/scoped-metrics")
    @csrf.exempt
    def scoped_metrics():
        body = request.get_json(silent=True)
        if not isinstance(body, dict):
            abort(400)
        try:
            # Team selection is confined to the production-value dashboard.
            report_database = team_database({})
            with report_database.get_sqla_engine() as engine, engine.connect() as connection:
                data = query_metrics(body.get("merchants"), body.get("section"), body.get("group", ""),
                                                body.get("start"), body.get("end"), body.get("fields"),
                                                connection.connection.driver_connection, body.get('rowProducts'))
            response = jsonify({**data, 'rowScopeApplied': body.get('rowProducts') is not None})
        except (TypeError, ValueError):
            abort(400)
        response.headers["Cache-Control"] = "no-store"
        return response

    @app.post("/shulianke/production-value")
    @csrf.exempt
    def production_value():
        body = request.get_json(silent=True)
        if not isinstance(body, dict) or (request.content_length or 0) > 4096:
            abort(400)
        scope = body.get("merchants")
        if not isinstance(scope, list) or not scope or len(scope) > len(MERCHANTS) or not all(
            isinstance(key, str) and key in MERCHANTS for key in scope
        ):
            abort(400)
        try:
            report_database = team_database(body)
            # Share the chart engine's DuckDB configuration when both views are queried together.
            with report_database.get_sqla_engine() as engine, engine.connect() as connection:
                data = query_value_report(
                    connection.connection.driver_connection, [MERCHANTS[key] for key in scope],
                    mode=body.get("mode", "calendar"),
                    start=body.get("start"), end=body.get("end"), days=body.get("days", 0),
                    grade=body.get("grade", ""), product=body.get("product", ""),
                    lead_product=body.get("lead_product", ""), grain=body.get("grain", "auto"),
                    row_products=body.get("rowProducts"),
                )
        except (TypeError, ValueError, OverflowError):
            abort(400)
        response = jsonify({**data, "rowScopeApplied": body.get("rowProducts") is not None})
        response.headers["Cache-Control"] = "no-store"
        return response

    @app.post("/shulianke/scoped-chart")
    @csrf.exempt
    def scoped_chart():
        from operations.chart_preview import SHAPES, advanced_preview
        from superset.mcp_service.chart.preview_utils import (
            _generate_table_preview_from_data,
            _generate_vega_lite_preview_from_data,
        )

        body = request.get_json(silent=True)
        if not isinstance(body, dict) or (request.content_length or 0) > 125_000:
            abort(400)
        rows, kind = body.get("rows"), body.get("kind")
        if not isinstance(rows, list) or not 0 < len(rows) <= 120:
            abort(400)

        def scalar(value):
            return (value is None or isinstance(value, bool) or
                    isinstance(value, str) and len(value) <= 220 or
                    type(value) in (int, float) and abs(value) < 1e100 and isfinite(value))

        if any(not isinstance(row, dict) or len(row) > 18 or
               any(len(key) > 120 or not scalar(value) for key, value in row.items()) for row in rows):
            abort(400)
        if not isinstance(kind, str):
            abort(400)
        if kind in SHAPES:
            axes = body.get("axes", {})
            if not isinstance(axes, dict) or any(not isinstance(value, str) or len(value) > 120 for value in axes.values()):
                abort(400)
            try:
                response = jsonify(spec=advanced_preview(kind, rows, axes))
            except ValueError:
                abort(400)
        elif kind == "table":
            preview = _generate_table_preview_from_data(rows, {"viz_type": "table"})
            response = jsonify(rowCount=preview.row_count)
        elif kind in ("bar", "line", "area", "pie", "scatter"):
            if any(set(row) != {"label", "value"} or not isinstance(row["label"], str) or
                   type(row["value"]) not in (int, float) for row in rows):
                abort(400)
            preview = _generate_vega_lite_preview_from_data(
                rows, {"viz_type": kind, "x_axis": "label", "metrics": ["value"]},
            )
            spec = preview.specification
            if "x" in spec.get("encoding", {}):
                spec["encoding"]["x"].update(type="ordinal", sort=None)
            response = jsonify(spec=spec)
        else:
            abort(400)
        response.headers["Cache-Control"] = "no-store"
        return response

    install_operations_filter_controls(app)

    @before_render_template.connect_via(app)
    def show_fixed_dashboard_as_read_only(sender, template, context, **kwargs):
        if request.path not in OPERATIONS_DASHBOARDS or template.name != "superset/spa.html":
            return
        # Dashboard title links and edit actions use the roles in the SPA payload.
        # Keep the presentation change local to these pages.
        bootstrap = json.loads(context["bootstrap_data"])
        roles = bootstrap["user"]["roles"]
        edit_permissions = {
            ("can_explore", "Superset"),
            ("can_write", "Dashboard"),
            ("can_write", "Chart"),
        }
        bootstrap["user"]["roles"] = {
            role: [permission for permission in permissions if tuple(permission) not in edit_permissions]
            for role, permissions in roles.items()
        }
        context["bootstrap_data"] = json.dumps(bootstrap)

    pack = get_language_pack("zh") or {}
    chart_labels = {
        "Update chart": "更新图表",
        "Run query": "运行查询",
        "Run Query": "运行查询",
        "Menu actions trigger": "更多图表操作",
        "No data": "暂无数据",
        "Loading filter values": "正在加载筛选选项",
        "Failed to save slice": "图表保存失败",
        "Download as CSV": "下载 CSV",
        "Download as Excel": "下载 Excel",
        "Download as JSON": "下载 JSON",
        "Download chart as image": "将图表下载为图片",
        "Full screen": "全屏",
        "Exit full screen": "退出全屏",
        "Chart type": "图表类型",
        "Sankey Chart": "桑基图",
        "Gantt Chart": "甘特图",
        "Graph Chart": "关系图",
        "Cartodiagram": "地图统计图",
        "DEPRECATED": "已弃用",
    }
    pack.get("locale_data", {}).get("superset", {}).update({key: [label] for key, label in chart_labels.items()})
    localized_pack = json.dumps(pack, ensure_ascii=False)

    @app.after_request
    def localize_editor_labels(response):
        if request.path != "/superset/language_pack/zh/" or response.status_code not in {200, 304}:
            return response
        response.direct_passthrough = False
        response.status_code = 200
        response.set_data(localized_pack)
        response.mimetype = "application/json"
        for header in ("ETag", "Last-Modified", "Expires", "Accept-Ranges"):
            response.headers.pop(header, None)
        response.headers["Cache-Control"] = "no-cache"
        return response

    origins = {"127.0.0.1": "http://127.0.0.1:8794", "localhost": "http://localhost:8794"}
    claim_directory = root / ".yunti-editor-claims"

    @app.get("/yunti-explore/mark.svg")
    def yunti_brand_mark():
        return send_file(root / "yunti-mark.svg", mimetype="image/svg+xml", max_age=0)

    @app.get("/yunti-explore/manifest.json")
    def yunti_brand_manifest():
        return jsonify(name=APP_NAME, short_name=APP_NAME, start_url="/", display="standalone",
                       icons=[{"src": APP_ICON, "sizes": "any", "type": "image/svg+xml"}])

    @app.get("/yunti-explore/responsive.css")
    def yunti_explore_styles():
        return send_file(root / "yunti-explore.css", mimetype="text/css", max_age=0)

    @app.get("/yunti-explore/ui.js")
    def yunti_explore_ui():
        return send_file(root / "yunti-explore-ui.js", mimetype="application/javascript", max_age=0)

    @app.get("/yunti-explore/chart-points.js")
    def yunti_chart_points():
        return send_file(root / "yunti-chart-points.js", mimetype="application/javascript", max_age=0)

    @app.after_request
    def style_embedded_explore(response):
        standalone = request.args.get("standalone")
        points = standalone == "1" and request.args.get("yunti_points") == "1"
        prefix = request.script_root if getattr(g, "bookln_explore", None) else ""
        if (
            request.path not in {"/explore", "/explore/", "/superset/explore/"}
            or not prefix and request.headers.get("Sec-Fetch-Dest") != "iframe"
            or (standalone not in {None, "0"} and not points and not prefix)
            or response.status_code != 200
            or response.mimetype != "text/html"
            or response.direct_passthrough
        ):
            return response
        html = response.get_data(as_text=True).replace(
            '/static/assets/pwa-manifest.json?v=4', '/yunti-explore/manifest.json'
        )
        if prefix:
            if g.bookln_explore.get("readOnly"):
                html = html.replace(f'"{prefix}/static/assets/', '"/static/assets/')
                response.set_data(html)
                return response
            html = re.sub(r'(src|href)="(/(?:static/|yunti-explore/))', rf'\1="{prefix}\2', html)
            html = html.replace("&quot;/yunti-explore/mark.svg&quot;", f"&quot;{prefix}/yunti-explore/mark.svg&quot;")
        if standalone == "1" and not points:
            response.set_data(html)
            return response
        asset = f'<link rel="stylesheet" href="{prefix}/yunti-explore/responsive.css">'
        if not points and "</head>" in html:
            html = html.replace("</head>", asset + "</head>", 1)
        nonce_factory = app.jinja_env.globals.get("csp_nonce")
        if callable(nonce_factory) and "</body>" in html:
            nonce = nonce_factory()
            if nonce and re.fullmatch(r"[A-Za-z0-9_-]+", nonce):
                if not points and "<head>" in html:
                    # Request a fresh translation URL even when the stock language pack is cached.
                    bootstrap = (
                        f'<script nonce="{nonce}">(() => {{const fetchPack = window.fetch.bind(window);'
                        'window.fetch = (url, init) => fetchPack(url === "/superset/language_pack/zh/" '
                        '? url + "?yunti-chart-labels=1" : url, init);})();</script>'
                    )
                    html = html.replace("<head>", "<head>" + bootstrap, 1)
                script = "chart-points.js" if points else "ui.js"
                asset = f'<script nonce="{nonce}" src="{prefix}/yunti-explore/{script}"></script>'
                html = html.replace("</body>", asset + "</body>", 1)
        response.set_data(html)
        return response

    @app.post("/yunti-explore/session/")
    @csrf.exempt
    def start_yunti_editor():
        host = request.host.split(":", 1)[0]
        origin = request.headers.get("Origin")
        if request.remote_addr not in {"127.0.0.1", "::1"} or not origin or origins.get(host) != origin:
            abort(403)
        if request.content_length is None or request.content_length > 2048:
            abort(400)
        ticket = request.form.get("ticket", "")
        if not re.fullmatch(r"[A-Za-z0-9_-]{1,1024}\.[a-f0-9]{64}", ticket):
            abort(403)
        data, signature = ticket.split(".")
        try:
            key = (root / "yunti-editor.key").read_bytes()
            expected = hmac.new(key, data.encode("ascii"), hashlib.sha256).hexdigest()
            if len(key) != 32 or not hmac.compare_digest(expected, signature):
                abort(403)
            claim = json.loads(base64.urlsafe_b64decode(data + "=" * (-len(data) % 4)))
        except (OSError, ValueError):
            abort(403)

        now = int(time.time())
        if (
            not isinstance(claim, dict) or claim.get("origin") != origin
            or type(claim.get("exp")) is not int or not now <= claim["exp"] <= now + 60
            or not re.fullmatch(r"[a-f0-9]{32}", str(claim.get("nonce", "")))
        ):
            abort(403)
        form_key = claim.get("key")
        slice_id = claim.get("slice")
        if type(slice_id) is int and 0 < slice_id <= 9007199254740991 and form_key is None:
            view_query = {"slice_id": slice_id}
        elif slice_id is None and re.fullmatch(r"[A-Za-z0-9_-]{1,80}", str(form_key or "")):
            view_query = {"form_data_key": form_key}
        else:
            abort(403)

        claim_directory.mkdir(mode=0o700, exist_ok=True)
        for previous in claim_directory.iterdir():
            try:
                if previous.stat().st_mtime < now - 90:
                    previous.unlink(missing_ok=True)
            except FileNotFoundError:
                continue
        try:
            descriptor = os.open(claim_directory / claim["nonce"], os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        except FileExistsError:
            abort(409)
        os.close(descriptor)

        if not current_user.is_authenticated:
            editor = app.appbuilder.sm.find_user(username="yunti_local_editor")
            if not editor or not editor.active or {role.name for role in editor.roles} != {"Yunti Local Chart Editor"}:
                abort(503)
            if not login_user(editor, remember=False):
                abort(403)

        response = redirect("/explore/?" + urlencode(view_query), code=303)
        response.headers["Cache-Control"] = "no-store"
        return response


FLASK_APP_MUTATOR = configure_yunti_editor


EXTRA_CATEGORICAL_COLOR_SCHEMES = [{
    "id": "operationsCool", "label": "紫蓝青绿", "description": "经营报表配色",
    "colors": ["#5c4bdd", "#168e7f", "#266add", "#148aa8", "#5d9845", "#333d91",
               "#4f9ce3", "#55ab91", "#9267d9", "#73bae4", "#30577c", "#8cad5e"],
}]

/**
 * Interface localisation for NSCB Desktop (iOS + desktop).
 *
 * The app ships a Chinese UI next to the original English one. Instead of
 * threading a translation function through ~2000 lines of JSX, the translator
 * works on the rendered DOM: text nodes and user-facing attributes are mapped
 * through the dictionaries below and re-applied by a MutationObserver, so
 * dynamic values (counts, exit codes, progress messages) keep working and React
 * re-renders are translated automatically.
 *
 * The selected language is persisted in the app settings store under the
 * `language` key ("zh" | "en") and is switchable from Settings -> Language.
 */
import * as api from './api';

export type Language = 'zh' | 'en';

let currentLang: Language = 'en';
let observerStarted = false;
let applying = false;

const EXACT: Record<string, string> = {
    "Compress": "压缩",
    "Decompress": "解压",
    "Merge": "合并",
    "Convert": "转换",
    "Split": "拆分",
    "Split to Files": "拆分为文件",
    "Create/Repack": "创建/重打包",
    "Create / Repack": "创建 / 重打包",
    "Info": "信息",
    "Rename": "重命名",
    "Batch Merge": "批量合并",
    "Verify": "校验",
    "Settings": "设置",
    " available": " 可更新",
    "nscb_rust Backend": "nscb_rust 后端",
    "nscb_rust backend": "nscb_rust 后端",
    "Drop ": "拖入",
    " here or ": "，或点击",
    "files/folders": "文件/文件夹",
    "files": "文件",
    " or ": "，或",
    "browse": "浏览",
    "browse folder": "浏览文件夹",
    "Supports NSP, XCI, NSZ, XCZ, NCZ files": "支持 NSP、XCI、NSZ、XCZ、NCZ 文件",
    "Files": "文件",
    " Output Directory": " 输出目录",
    "Default: same as source file": "默认：与源文件相同",
    "Browse": "浏览",
    " Cancel": " 取消",
    " Clear All": " 全部清除",
    "Waiting...": "等待中…",
    "Compression Options": "压缩选项",
    "Compression Level": "压缩级别",
    "Fast": "快速",
    "Normal": "标准",
    "Great": "高质量",
    "Ultra": "极致",
    "Output Format": "输出格式",
    "XCI (Game Cartridge)": "XCI（游戏卡带）",
    "NSP (eShop Package)": "NSP（eShop 安装包）",
    "Convert Options": "转换选项",
    "Convert NSP → XCI": "将 NSP 转换为 XCI",
    "Convert XCI → NSP": "将 XCI 转换为 NSP",
    "Split Options": "拆分选项",
    "Output individual XCI files": "输出单独的 XCI 文件",
    "Output individual NSP files": "输出单独的 NSP 文件",
    "Compress NSP/XCI files to NSZ/XCZ format": "将 NSP/XCI 文件压缩为 NSZ/XCZ 格式",
    "Drop NSP or XCI files to compress": "拖入要压缩的 NSP 或 XCI 文件",
    "Start Compression": "开始压缩",
    "Starting compression...": "正在开始压缩…",
    "Decompress NSZ/XCZ/NCZ files back to NSP/XCI format": "将 NSZ/XCZ/NCZ 文件解压还原为 NSP/XCI 格式",
    "Drop NSZ, XCZ, or NCZ files to decompress": "拖入要解压的 NSZ、XCZ 或 NCZ 文件",
    "Start Decompression": "开始解压",
    "Starting decompression...": "正在开始解压…",
    "Convert between NSP and XCI formats": "在 NSP 与 XCI 格式之间转换",
    "Drop NSP or XCI files to convert": "拖入要转换的 NSP 或 XCI 文件",
    "Start Conversion": "开始转换",
    "Starting conversion...": "正在开始转换…",
    "Split multi-title files into per-title NCA folders": "将多标题文件拆分为按标题分组的 NCA 文件夹",
    "Drop NSP or XCI files to split into per-title NCA folders": "拖入要拆分为按标题 NCA 文件夹的 NSP 或 XCI 文件",
    "Start Split": "开始拆分",
    "Starting split...": "正在开始拆分…",
    "Split multi-title files into individual NSP/XCI files": "将多标题文件拆分为独立的 NSP/XCI 文件",
    "Drop NSP or XCI files to split into individual titles": "拖入要拆分为独立标题的 NSP 或 XCI 文件",
    "Starting split to files...": "正在开始拆分为文件…",
    "Merge, downgrade, or repack Switch files into a single output": "将 Switch 文件合并、降级或重打包为单个输出",
    "Input Files": "输入文件",
    "Drop base game, update, and DLC files": "拖入本体、更新和 DLC 文件",
    "Merge Options": "合并选项",
    "Single XCI with all content": "包含全部内容的单个 XCI",
    "Single NSP with all content": "包含全部内容的单个 NSP",
    "Exclude Delta Fragments": "排除增量片段",
    "Skip delta NCA fragments during merge": "合并时跳过增量 NCA 片段",
    "Show Firmware Info": "显示固件信息",
    "Print before/after firmware version info during merge": "合并时打印前后固件版本信息",
    "RSV Cap": "RSV 上限",
    "Optional — caps RequiredSystemVersion": "可选 — 限制 RequiredSystemVersion",
    "Cap the RequiredSystemVersion to a specific value": "将 RequiredSystemVersion 限制为指定值",
    "Key Generation Patch": "密钥代次补丁",
    "Optional — lowers NCA key generation": "可选 — 降低 NCA 密钥代次",
    "Lower NCA key generation to a specific value": "将 NCA 密钥代次降低为指定值",
    "Start Merge": "开始合并",
    "Starting merge...": "正在开始合并…",
    "View content details or metadata summary of NSP/XCI files": "查看 NSP/XCI 文件的内容详情或元数据摘要",
    "Drop NSP, XCI, NSZ, or XCZ files to inspect": "拖入要查看的 NSP、XCI、NSZ 或 XCZ 文件",
    "Info Mode": "信息模式",
    "Output Type": "输出类型",
    "Content Details": "内容详情",
    "Metadata Summary": "元数据摘要",
    "Detailed content listing with title IDs and versions": "包含标题 ID 和版本的详细内容列表",
    "File-level metadata summary": "文件级元数据摘要",
    "Get Info": "获取信息",
    "Fetching info...": "正在获取信息…",
    "Rename Switch files using metadata and NUTDB lookup": "使用元数据和 NUTDB 查询重命名 Switch 文件",
    "Input Files / Folders": "输入文件 / 文件夹",
    "Drop files or folders to rename": "拖入要重命名的文件或文件夹",
    "Rename Options": "重命名选项",
    "Basic": "基础",
    "Advanced": "高级",
    "Rename Mode": "重命名模式",
    "Force": "强制",
    "Skip Correct TID": "跳过 TID 正确项",
    "Skip If TID": "含 TID 则跳过",
    "Add Language": "添加语言",
    "No": "否",
    "Yes": "是",
    "Tag only": "仅标记",
    "Include language information in filename": "在文件名中包含语言信息",
    "Version Handling": "版本处理",
    "Include version": "包含版本",
    "Exclude version": "排除版本",
    "Exclude v0 for XCI": "XCI 排除 v0",
    "Include v0": "包含 v0",
    "Omit v0 for XCI": "XCI 省略 v0",
    "Whether to include v0 in XCI filenames": "XCI 文件名是否包含 v0",
    "DLC Rename": "DLC 重命名",
    "Game Name": "游戏名称",
    "[TitleID]": "[标题ID]",
    "[vVersion]": "[版本]",
    "Format preview": "格式预览",
    "Language": "语言",
    "DLC Naming": "DLC 命名",
    "Off": "关闭",
    "Full name": "完整名称",
    "Tag mode": "标记模式",
    "Version — XCI v0": "版本 — XCI v0",
    "NUTDB Utilities": "NUTDB 工具",
    "Refresh NUTDB Cache": "刷新 NUTDB 缓存",
    "Update the local NUTDB title database cache": "更新本地 NUTDB 标题数据库缓存",
    "Title ID Lookup": "标题 ID 查询",
    "Lookup": "查询",
    "e.g. 0100F8F0000A2000": "例如 0100F8F0000A2000",
    "Look up a title ID in the NUTDB database": "在 NUTDB 数据库中查询标题 ID",
    "Start Rename": "开始重命名",
    "Renaming files...": "正在重命名文件…",
    "Refreshing NUTDB cache...": "正在刷新 NUTDB 缓存…",
    "Repack a split NCA folder back into an NSP file": "将拆分后的 NCA 文件夹重新打包为 NSP 文件",
    "Input Folder": "输入文件夹",
    "NCA Source Folder": "NCA 源文件夹",
    "Select the folder produced by Split...": "选择由「拆分」生成的文件夹…",
    "Start Repack": "开始重打包",
    "Starting repack...": "正在开始重打包…",
    "Manage backend binary and encryption keys": "管理后端程序和加密密钥",
    "Tools": "工具",
    "Backend Binary (nscb_rust)": "后端程序（nscb_rust）",
    "Unknown version (manually imported)": "版本未知（手动导入）",
    "Checking...": "检查中…",
    "Check for Update": "检查更新",
    "Import Manually": "手动导入",
    "Encryption Keys": "加密密钥",
    "Keys installed": "密钥已安装",
    "No keys found": "未找到密钥",
    " Import Keys": " 导入密钥",
    "Temporary Directory": "临时目录",
    "Large working files for compression, decompression, merge, and rename. Leave blank to use the OS default.": "压缩、解压、合并和重命名时使用的大型工作文件。留空则使用系统默认目录。",
    "OS default temporary directory": "系统默认临时目录",
    "Reset": "重置",
    "Network": "网络",
    "Proxy Prefix": "代理前缀",
    "URL prefix for proxying GitHub downloads (e.g. https://gh-proxy.org/)": "用于代理 GitHub 下载的 URL 前缀（例如 https://gh-proxy.org/）",
    "NUTDB Source URL": "NUTDB 源地址",
    "Override the default NUTDB title database URL": "覆盖默认的 NUTDB 标题数据库地址",
    "One-time setup: import encryption keys": "首次设置：导入加密密钥",
    "Importing...": "正在导入…",
    " Import Keys File": " 导入密钥文件",
    "Loading...": "加载中…",
    "Ready to go!": "准备就绪！",
    "Backend imported manually": "后端已手动导入",
    "Could not reach GitHub. Check your network connection.": "无法连接 GitHub，请检查网络连接。",
    "Auto-merge all games in a folder, skipping already-merged titles": "自动合并文件夹中的所有游戏，跳过已合并的标题",
    "Folders": "文件夹",
    "Base Folder": "基础文件夹",
    "Folder containing game subfolders...": "包含游戏子文件夹的文件夹…",
    "Each subfolder is treated as one game (base + updates + DLC)": "每个子文件夹视为一个游戏（本体 + 更新 + DLC）",
    "Output Folder ": "输出文件夹 ",
    "Required — all merged outputs go here": "必填 — 所有合并输出都保存在此",
    "Merged files are saved here. Existing outputs are checked to skip already-merged games.": "合并文件保存在此。会检查已有输出以跳过已合并的游戏。",
    "Scanning...": "扫描中…",
    "Scan Folder": "扫描文件夹",
    "Discovered Games": "已发现的游戏",
    "Pending": "待处理",
    "Skipped": "已跳过",
    "Running…": "进行中…",
    "Done": "完成",
    "Error": "错误",
    "Click to skip": "点击跳过",
    "Click to include": "点击包含",
    "Manually skipped": "已手动跳过",
    "Merge failed": "合并失败",
    "Batch merge complete!": "批量合并完成！",
    " is missing. Go to Settings > Tools to download or import it.": " 缺失。请前往「设置 > 工具」下载或导入。",
    "Open Settings": "打开设置",
    "Verify integrity of NSP/XCI/NSZ/XCZ container files": "校验 NSP/XCI/NSZ/XCZ 容器文件的完整性",
    "Drop NSP, NSX, NSZ, XCI, or XCZ files to verify": "拖入要校验的 NSP、NSX、NSZ、XCI 或 XCZ 文件",
    "Verification Level": "校验级别",
    "Mode": "模式",
    "Decryption (lv1)": "解密校验（lv1）",
    "Signature (lv2)": "签名校验（lv2）",
    "Full (lv3)": "完整校验（lv3）",
    "Decryption test only — checks that NCA content can be decrypted with current keys": "仅解密测试 — 检查能否用当前密钥解密 NCA 内容",
    "Signature verification — validates NCA signatures": "签名校验 — 验证 NCA 签名",
    "Full verification — decryption + signature + hash check": "完整校验 — 解密 + 签名 + 哈希校验",
    "Verifying...": "正在校验…",
    "Cancelled": "已取消",
    "Select your encryption keys file": "选择加密密钥文件",
    "Keys Files": "密钥文件",
    "All Files": "所有文件",
    "Switch Files": "Switch 文件",
    "Select nscb_rust backend binary": "选择 nscb_rust 后端程序",
    "Processing": "处理中",
    "Always included": "始终包含",
    "Always included — Language and DLC naming affect this portion": "始终包含 — 语言与 DLC 命名会影响此部分",
    "Always rename files": "总是重命名文件",
    "Append DLC tag to filename": "在文件名后附加 DLC 标记",
    "Append supported languages to the game name": "在游戏名称后附加支持的语言",
    "Click to exclude version": "点击排除版本",
    "Click to include version": "点击包含版本",
    "Completed successfully!": "全部完成！",
    "DLC Name": "DLC 名称",
    "DLC files are not renamed": "不重命名 DLC 文件",
    "DLC files renamed using resolved name from metadata or NUTDB": "使用元数据或 NUTDB 解析的名称重命名 DLC 文件",
    "Do not rename DLC files": "不重命名 DLC 文件",
    "Include version number in filename": "在文件名中包含版本号",
    "Name segment depends on available metadata and rename mode": "名称部分取决于可用的元数据和重命名模式",
    "Omit v0 for XCI files only": "仅对 XCI 文件省略 v0",
    "Omit version number from filename": "从文件名中省略版本号",
    "Remove file": "移除文件",
    "Rename DLC files with full name": "使用完整名称重命名 DLC 文件",
    "Resolved name used where available; [DLC N] tag always appended": "有可用名称时使用解析名称；始终附加 [DLC N] 标记",
    "Skip files that already contain a title ID": "跳过已包含标题 ID 的文件",
    "Skip files with correct title ID in name": "跳过名称中标题 ID 正确的文件",
    " file": " 个文件",
    " game": " 个游戏",
    " found": "",
    " selected": "已选择",
    " to merge": " 个待合并",
    " already merged": " 个已合并",
    " done": " 个已完成",
    " failed": " 个失败",
    " Language": " 语言",
    "App Language": "界面语言",
    "NSCB 桌面": "NSCB 桌面",
    "内置引擎 (built-in)": "内置引擎"
};

/** Whole-node patterns for strings that contain runtime values. */
const RULES: Array<[RegExp, string]> = [
    // Errors surfaced by the Rust command layer. Matched first so the fragment
    // translator cannot mangle English error text (" or " -> "，或").
    [/^Failed to copy keys: Failed to copy prod\.keys: No such file or directory \(os error 2\)$/, "导入密钥失败：找不到所选密钥文件（系统错误 2）"],
    [/^Failed to copy keys: Failed to copy prod\.keys: (.*)$/, "导入密钥失败：无法写入密钥文件（$1）"],
    [/^Failed to copy keys: (.*)$/, "导入密钥失败：$1"],
    [/^Failed to import backend: (.*)$/, "导入后端失败：$1"],
    [/^Failed to create verify filelist: (.*)$/, "创建校验清单失败：$1"],
    [/^Failed to start nscb_rust: (.*)$/, "启动转换引擎失败：$1"],
    [/^Failed to read file: (.*)$/, "读取文件失败：$1"],
    [/^Selected file does not exist$/, "所选文件不存在"],
    [/^Please select an nscb_rust backend binary$/, "请选择 nscb_rust 后端程序"],
    [/^Download failed: (.*)$/, "下载失败：$1"],
    [/^Installed: (.+)$/, "已安装：$1"],
    [/^Merging: (.+)$/, "合并中：$1"],
    [/^Completed with exit code: (-?\d+)$/, "已完成，退出码：$1"],
    [/^ERROR: (.+)$/, "错误：$1"],
    [/^Update failed: (.+)$/, "更新失败：$1"],
    [/^Downloading (.+)\.\.\.$/, "正在下载 $1…"],
    [/^Updated to (.+)$/, "已更新至 $1"],
    [/^Already up to date \((.+)\)$/, "已是最新版本（$1）"],
    [/^Looking up (.+)\.\.\.$/, "正在查询 $1…"],
    [/^Running: (.*)$/, "运行：$1"],
    [/^\[File (\d+)\/(\d+)\] (.*)$/, "[文件 $1/$2] $3"],
    [/^Start Batch Merge \((\d+)\)$/, "批量合并（$1）"],
    [/^ · (\d+) already merged$/, " · 已合并 $1"],
    [/^ · (\d+) done$/, " · 已完成 $1"],
    [/^ · (\d+) failed$/, " · 失败 $1"],
    [/^\((.+)\) available$/, "（$1）可更新"],
    [/^(\d+)\s+files?\s+selected$/i, "$1 个文件已选择"],
    [/^(\d+)\s+files?$/i, "$1 个文件"],
    [/^(\d+)\s+games?\s+found$/i, "已找到 $1 个游戏"],
    [/^(\d+)\s+to merge$/i, "待合并 $1"],
    [/^(\d+)\s+already merged$/i, "已合并 $1"],
    [/^(\d+)\s+done$/i, "已完成 $1"],
    [/^(\d+)\s+failed$/i, "失败 $1"]
];

const records = new WeakMap<Text, { src: string; out: string }>();

function withWhitespace(src: string, translated: string): string {
    const lead = src.match(/^\s*/)?.[0] ?? '';
    const trail = src.match(/\s*$/)?.[0] ?? '';
    return lead + translated + trail;
}

function translateByFragments(src: string): string | null {
    let out = src;
    let hit = false;
    for (const [en, zh] of FRAGMENTS) {
        if (out.includes(en)) {
            out = out.split(en).join(zh);
            hit = true;
        }
    }
    return hit ? out : null;
}

function translateString(src: string): string {
    if (!src || !/[A-Za-z]/.test(src)) return src;

    const raw = src.trim();
    if (!raw) return src;

    // Keys may carry the surrounding spaces React emits for split sentences
    // (e.g. " file", " found"), so try the raw text first.
    if (EXACT[src] !== undefined) {
        return EXACT[src];
    }
    if (EXACT[raw] !== undefined) {
        return withWhitespace(src, EXACT[raw]);
    }

    for (const [re, rep] of RULES) {
        if (re.test(raw)) {
            return withWhitespace(src, raw.replace(re, rep));
        }
    }

    const frag = translateByFragments(src);
    return frag ?? src;
}

const attrRecords = new WeakMap<Element, Map<string, { src: string; out: string }>>();

function translateAttributes(el: Element): void {
    for (const attr of ['placeholder', 'title', 'aria-label', 'alt']) {
        const value = el.getAttribute(attr);
        if (value === null) continue;

        let per = attrRecords.get(el);
        if (!per) {
            per = new Map();
            attrRecords.set(el, per);
        }
        const rec = per.get(attr);

        if (currentLang === 'zh') {
            // React may have written a fresh English value over our translation.
            const src = rec && value === rec.out ? rec.src : value;
            if (!/[A-Za-z]/.test(src)) continue;
            const out = translateString(src);
            if (out !== src) {
                per.set(attr, { src, out });
                applying = true;
                el.setAttribute(attr, out);
                applying = false;
            } else if (rec && value !== src) {
                per.set(attr, { src, out: src });
                applying = true;
                el.setAttribute(attr, src);
                applying = false;
            }
        } else if (rec && value === rec.out) {
            applying = true;
            el.setAttribute(attr, rec.src);
            applying = false;
        }
    }
}

/** Content that must never be translated: user data, paths and engine logs. */
const SKIP_SELECTOR = [
    '[data-i18n-skip]',
    '.output-console',
    '.file-name',
    '.file-path',
    '.batch-game-name',
    '.batch-game-output',
    '.fname-preview',
    '.nscb-files-name',
    '.nscb-files-path',
    '.nscb-files-status',
    '#nscb-log-overlay',
    '#nscb-log-button',
    'code',
    'pre',
    'textarea',
].join(',');

function translateTextNode(node: Text): void {
    const parent = node.parentElement;
    if (parent) {
        const tag = parent.tagName;
        if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'CODE' || tag === 'PRE' || tag === 'TEXTAREA') return;
        if (parent.closest(SKIP_SELECTOR)) return;
    }

    const rec = records.get(node);
    if (rec && node.data === rec.out) return;

    const src = node.data;
    if (!src || !/[A-Za-z]/.test(src)) return;

    let out = src;
    if (currentLang === 'zh') {
        // Plural "s" markers rendered as their own text node by React.
        if (src === 's' && parent) {
            const cls = parent.className || '';
            if (/count|summary/.test(cls)) {
                out = '';
            }
        }
        if (out === src) out = translateString(src);
    }

    if (out === src) {
        records.delete(node);
        return;
    }

    records.set(node, { src, out });
    applying = true;
    node.data = out;
    applying = false;
}

function walk(node: Node): void {
    if (node.nodeType === Node.TEXT_NODE) {
        translateTextNode(node as Text);
        return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const el = node as Element;
    if (el.closest(SKIP_SELECTOR)) return;
    const tag = el.tagName;
    if (tag === 'SCRIPT' || tag === 'STYLE') return;
    translateAttributes(el);
    const children = el.childNodes;
    for (let i = 0; i < children.length; i++) {
        walk(children[i]);
    }
}

function retranslateAll(): void {
    // First restore every node we own back to its English source, then (if
    // needed) translate again. This makes language switching lossless even
    // though React still holds the original English in its virtual DOM.
    const restore = (node: Node): void => {
        if (node.nodeType === Node.TEXT_NODE) {
            const text = node as Text;
            const rec = records.get(text);
            if (rec && text.data === rec.out) {
                applying = true;
                text.data = rec.src;
                applying = false;
            }
            return;
        }
        node.childNodes.forEach(restore);
    };
    try {
        restore(document.body);
        if (currentLang === 'zh') {
            walk(document.body);
        }
    } catch (error) {
        // Translation must never take the app down.
        console.error('[nscb][i18n] retranslateAll failed', error);
    }
}

const FRAGMENTS: Array<[string, string]> = [
    ['files/folders', '文件/文件夹'],
    ['browse folder', '浏览文件夹'],
    ['browse', '浏览'],
    ['Drop ', '拖入'],
    [' here or ', '，或点击'],
    [' or ', '，或'],
    ['files', '文件'],
    [' · ', ' · '],
];

let iosDetected = false;

/**
 * The iOS build links the engine in-process, so the desktop-only "backend
 * binary" management row (update / manual import) makes no sense there.
 */
function ensurePlatformAdjustments(): void {
    if (!iosDetected) return;
    document.querySelectorAll('.settings-row').forEach((row) => {
        const heading = row.querySelector('h4');
        if (!heading) return;
        const text = heading.textContent || '';
        if (text.includes('Backend Binary') || text.includes('后端程序')) {
            (row as HTMLElement).style.display = 'none';
        }
    });
}

function ensureLanguageSection(): void {
    ensurePlatformAdjustments();
    const grid = document.querySelector('.settings-grid');
    if (!grid) return;
    if (grid.querySelector('[data-i18n-lang]')) return;

    const section = document.createElement('div');
    section.className = 'settings-section';
    section.setAttribute('data-i18n-lang', '1');
    section.innerHTML = [
        '<h3 class="settings-section-title">Language</h3>',
        '<div class="settings-row">',
        '  <div class="settings-row-label">',
        '    <h4>App Language</h4>',
        '    <p data-i18n-skip>中文 / English — 切换后立即生效，No restart needed.</p>',
        '  </div>',
        '  <div class="settings-row-control">',
        '    <select class="lang-select" data-i18n-skip>',
        '      <option value="zh">中文（简体）</option>',
        '      <option value="en">English</option>',
        '    </select>',
        '  </div>',
        '</div>',
    ].join('\n');

    const select = section.querySelector('select') as HTMLSelectElement;
    select.value = currentLang;
    select.addEventListener('change', () => {
        void setLanguage(select.value as Language);
    });

    grid.appendChild(section);
    walk(section);
}

function startObserver(): void {
    if (observerStarted) return;
    observerStarted = true;

    const observer = new MutationObserver((mutations) => {
        if (applying) return;
        for (const mutation of mutations) {
            if (mutation.type === 'characterData') {
                translateTextNode(mutation.target as Text);
            } else if (mutation.type === 'childList') {
                mutation.addedNodes.forEach((node) => {
                    if (currentLang === 'zh') walk(node);
                });
                ensureLanguageSection();
            } else if (mutation.type === 'attributes') {
                translateAttributes(mutation.target as Element);
            }
        }
    });

    observer.observe(document.body, {
        subtree: true,
        childList: true,
        characterData: true,
        attributes: true,
        attributeFilter: ['placeholder', 'title', 'aria-label', 'alt'],
    });
}

export function getLanguage(): Language {
    return currentLang;
}

export function isChinese(): boolean {
    return currentLang === 'zh';
}

export async function setLanguage(lang: Language): Promise<void> {
    currentLang = lang;
    try {
        await api.saveSetting('language', lang);
    } catch {
        // settings are best-effort; the UI still switches
    }
    retranslateAll();
    const select = document.querySelector('[data-i18n-lang] select') as HTMLSelectElement | null;
    if (select) select.value = lang;
}

function detectLanguage(saved: string): Language {
    if (saved === 'zh' || saved === 'en') return saved;
    const nav = (typeof navigator !== 'undefined' ? navigator.language : '') || '';
    return nav.toLowerCase().startsWith('zh') ? 'zh' : 'en';
}

export async function initI18n(): Promise<void> {
    let saved = '';
    try {
        saved = await api.getSetting('language');
    } catch {
        saved = '';
    }

    try {
        iosDetected = await api.isIos();
        if (iosDetected) {
            document.documentElement.classList.add('ios');
        }
    } catch {
        iosDetected = false;
    }

    currentLang = detectLanguage(saved);
    startObserver();
    retranslateAll();
    ensureLanguageSection();

    // React mounts asynchronously; re-run a couple of times to catch the
    // first paint (loading screen, setup page, sidebar, hidden pages).
    for (const delay of [150, 800]) {
        window.setTimeout(() => {
            retranslateAll();
            ensureLanguageSection();
        }, delay);
    }
}

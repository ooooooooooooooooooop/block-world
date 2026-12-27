import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const css = readFileSync(new URL('../styles.css', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const indexHtmlPath = fileURLToPath(new URL('../index.html', import.meta.url));

const v096Start = css.indexOf('/* v0.9.6 WP-3');
const v096 = v096Start >= 0 ? css.slice(v096Start) : '';

function extractBlock(source, selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = source.match(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`, 's'));
  assert.ok(match, `Missing CSS rule block for ${selector}`);
  return match[1];
}

function splitMedia(section) {
  const mediaMatch = section.match(/@media\s*\(max-width:\s*700px\)\s*\{([\s\S]*)\n\}/);
  assert.ok(mediaMatch, 'Missing @media (max-width: 700px) block in v0.9.6 WP-3');
  const beforeMedia = section.slice(0, mediaMatch.index);
  const afterMedia = section.slice(mediaMatch.index + mediaMatch[0].length);
  return {
    outsideMedia: beforeMedia + afterMedia,
    insideMobileMedia: mediaMatch[1],
  };
}

test('v0.9.6 WP-3 section appends after v0.9.5 WP-C and balances all CSS braces', () => {
  assert.ok(v096Start > css.indexOf('/* v0.9.5 WP-C'), 'v0.9.6 WP-3 must appear after v0.9.5 WP-C');

  const stripped = css.replace(/\/\*[\s\S]*?\*\//g, '');
  let depth = 0;
  for (const brace of stripped.match(/[{}]/g) ?? []) {
    depth += brace === '{' ? 1 : -1;
    assert.ok(depth >= 0, 'Unexpected closing brace in styles.css');
  }
  assert.equal(depth, 0, 'Unbalanced braces in styles.css');
});

test('移动端地图占比、缩放按钮与详情操作区规则严格隔离在 @media (max-width: 700px) 内', () => {
  const { outsideMedia, insideMobileMedia } = splitMedia(v096);

  // Desktop isolation: no map or poi-detail rules may leak outside @media (max-width: 700px)
  assert.doesNotMatch(outsideMedia, /#map-panel|\.map-layout|\.map-view|\.map-sidebar|\.map-zoom|#poi-detail/);

  const unselectedView = extractBlock(
    insideMobileMedia,
    '#map-panel .map-layout:has(.map-sidebar[data-sheet-collapsed="false"] #poi-detail[hidden]):has(#map-cluster-picker[hidden]) .map-view',
  );
  assert.match(unselectedView, /flex:\s*0 0 46%;/);
  assert.match(unselectedView, /min-height:\s*240px;/);
  assert.match(unselectedView, /height:\s*auto;/);

  const unselectedSidebar = extractBlock(
    insideMobileMedia,
    '#map-panel .map-layout:has(.map-sidebar[data-sheet-collapsed="false"] #poi-detail[hidden]):has(#map-cluster-picker[hidden]) .map-sidebar',
  );
  assert.match(unselectedSidebar, /flex:\s*1 1 54%;/);
  assert.match(unselectedSidebar, /height:\s*54%;/);
  assert.match(unselectedSidebar, /max-height:\s*54%;/);
  assert.match(unselectedSidebar, /min-height:\s*0;/);

  const selectedView = extractBlock(
    insideMobileMedia,
    '#map-panel .map-layout:has(.map-sidebar[data-sheet-collapsed="false"] #poi-detail:not([hidden])) .map-view',
  );
  assert.match(selectedView, /flex:\s*0 0 40%;/);
  assert.match(selectedView, /min-height:\s*224px;/);
  assert.match(selectedView, /height:\s*auto;/);

  const selectedSidebar = extractBlock(
    insideMobileMedia,
    '#map-panel .map-layout:has(.map-sidebar[data-sheet-collapsed="false"] #poi-detail:not([hidden])) .map-sidebar',
  );
  assert.match(selectedSidebar, /flex:\s*1 1 60%;/);
  assert.match(selectedSidebar, /height:\s*60%;/);
  assert.match(selectedSidebar, /max-height:\s*60%;/);
  assert.match(selectedSidebar, /min-height:\s*0;/);

  const mapZoom = extractBlock(insideMobileMedia, '#map-panel .map-zoom');
  assert.match(mapZoom, /top:\s*8px;/);
  assert.match(mapZoom, /right:\s*8px;/);
  assert.match(mapZoom, /gap:\s*4px;/);

  const mapZoomBtn = extractBlock(insideMobileMedia, '#map-panel .map-zoom button');
  assert.match(mapZoomBtn, /min-height:\s*36px;/);
  assert.match(mapZoomBtn, /padding:\s*0 10px;/);

  const detailActions = extractBlock(insideMobileMedia, '#poi-detail .poi-detail-actions');
  assert.match(detailActions, /max-height:\s*none;/);
  assert.match(detailActions, /overflow:\s*visible;/);
});

test('#photo-preview 双端纵向 flex 可滚动防压扁，底部操作区与评分详情不收缩', () => {
  const { outsideMedia, insideMobileMedia } = splitMedia(v096);

  const previewDialog = extractBlock(outsideMedia, '#photo-preview:not([hidden])');
  assert.match(previewDialog, /display:\s*flex;/);
  assert.match(previewDialog, /flex-direction:\s*column;/);
  assert.match(previewDialog, /max-height:\s*min\(88dvh,\s*calc\(100dvh - 24px\)\);/);
  assert.match(previewDialog, /overflow-y:\s*auto;/);
  assert.match(previewDialog, /overscroll-behavior:\s*contain;/);

  const previewImg = extractBlock(outsideMedia, '#photo-preview #preview-image');
  assert.match(previewImg, /flex:\s*0 0 auto;/);
  assert.match(previewImg, /min-height:\s*150px;/);
  assert.match(previewImg, /max-height:\s*min\(42dvh,\s*320px\);/);
  assert.match(previewImg, /object-fit:\s*contain;/);

  const dialogActions = extractBlock(outsideMedia, '#photo-preview .dialog-actions');
  assert.match(dialogActions, /flex:\s*0 0 auto;/);

  const noShrinkBlock = extractBlock(
    outsideMedia,
    '#photo-preview #photo-score,\n#photo-preview details.postcard-custom,\n#photo-preview .dialog-actions,\n#photo-preview .photo-actions',
  );
  assert.match(noShrinkBlock, /flex-shrink:\s*0;/);

  const mobilePreviewImg = extractBlock(insideMobileMedia, '#photo-preview #preview-image');
  assert.match(mobilePreviewImg, /max-height:\s*29dvh;/);
});

test('index.html 中 #poi-search placeholder 已精简为防截断文案', () => {
  assert.match(
    html,
    /<input id="poi-search" placeholder="搜索地点、美食、地铁、钓鱼…" aria-label="搜索地点">/,
  );
  assert.doesNotMatch(html, /搜索地点、钓鱼、鱼竿、收购、茶饮或米粉/);
});

test('真实无头 Chromium getBoundingClientRect() 几何断言（移动端 390×844 与桌面端 1280×720）', () => {
  const pythonScript = `
import json, pathlib, sys
from playwright.sync_api import sync_playwright

index_path = pathlib.Path(sys.argv[1]).resolve()
index_url = index_path.as_uri()
css_url = (index_path.parent / 'styles.css').resolve().as_uri()

SAMPLE_SVG_16_9 = (
    "data:image/svg+xml;charset=utf-8,"
    "<svg xmlns='http://www.w3.org/2000/svg' width='1280' height='720' viewBox='0 0 1280 720'>"
    "<rect width='1280' height='720' fill='%2325443a'/>"
    "<circle cx='640' cy='360' r='180' fill='%23e8c97a'/>"
    "</svg>"
)

def open_clean_page(browser, width, height, touch=False):
    context = browser.new_context(viewport={'width': width, 'height': height}, has_touch=touch)
    page = context.new_page()
    def handle_route(route):
        url = route.request.url
        if url == index_url or url == css_url or url.startswith('data:'):
            route.continue_()
        else:
            route.abort()
    page.route('**/*', handle_route)
    page.goto(index_url, wait_until='domcontentloaded')
    if touch:
        page.evaluate("() => { document.documentElement.setAttribute('data-touch', '1'); }")
    return context, page

with sync_playwright() as p:
    browser = p.chromium.launch(
        headless=True,
        args=['--disable-gpu', '--use-angle=swiftshader'],
    )
    try:
        result = {}

        # 1. 移动端 390x844: 地图布局 + 缩放按钮与比例尺 + 详情操作按钮 + 搜索框占位符
        ctx_m, page_m = open_clean_page(browser, 390, 844, touch=True)
        mobile_map = page_m.evaluate("""() => {
            const mapPanel = document.getElementById('map-panel');
            mapPanel.hidden = false;
            const sidebar = document.getElementById('map-sidebar');
            sidebar.setAttribute('data-sheet-collapsed', 'false');
            const detail = document.getElementById('poi-detail');
            detail.hidden = true;
            document.getElementById('map-cluster-picker').hidden = true;
            const scale = document.getElementById('map-scale');
            scale.textContent = '200 m';

            const layoutRect = document.querySelector('#map-panel .map-layout').getBoundingClientRect();
            const viewUnselected = document.querySelector('#map-panel .map-view').getBoundingClientRect();
            const zoomUnselected = document.querySelector('#map-panel .map-zoom').getBoundingClientRect();
            const scaleUnselected = scale.getBoundingClientRect();

            // 测量 #poi-search 占位符溢出（将 placeholder 文本临时放入 value 验证 scrollWidth <= clientWidth + 1）
            const search = document.getElementById('poi-search');
            const prevVal = search.value;
            search.value = search.placeholder;
            const searchScrollW = search.scrollWidth;
            const searchClientW = search.clientWidth;
            search.value = prevVal;

            // 切换到选中 POI 详情态
            detail.hidden = false;
            detail.innerHTML =
                '<div class="poi-detail-actions"><div class="poi-actions">' +
                '<button type="button" class="primary">导航前往</button>' +
                '<button type="button" class="secondary">收藏地点</button>' +
                '<button type="button" class="secondary">设为起点</button>' +
                '</div></div>' +
                '<div class="poi-detail-body"><h3>五一广场</h3>' +
                '<p>地铁 1/2 号线换乘核心，步行可达黄兴南路步行街与坡子街。</p>' +
                '<p>资料来源 <a href="#src">查看原始来源</a></p></div>';

            const layoutRectSel = document.querySelector('#map-panel .map-layout').getBoundingClientRect();
            const viewSelected = document.querySelector('#map-panel .map-view').getBoundingClientRect();
            const zoomSelected = document.querySelector('#map-panel .map-zoom').getBoundingClientRect();
            const scaleSelected = scale.getBoundingClientRect();
            const actionButtons = Array.from(detail.querySelectorAll('.poi-detail-actions button')).map((btn) => {
                const r = btn.getBoundingClientRect();
                return { text: btn.textContent.trim(), top: r.top, bottom: r.bottom, height: r.height };
            });

            return {
                unselected: {
                    layoutH: layoutRect.height,
                    viewH: viewUnselected.height,
                    ratio: viewUnselected.height / layoutRect.height,
                    zoomBottom: zoomUnselected.bottom,
                    scaleTop: scaleUnselected.top,
                    zoomScaleGap: scaleUnselected.top - zoomUnselected.bottom,
                },
                selected: {
                    layoutH: layoutRectSel.height,
                    viewH: viewSelected.height,
                    ratio: viewSelected.height / layoutRectSel.height,
                    zoomBottom: zoomSelected.bottom,
                    scaleTop: scaleSelected.top,
                    zoomScaleGap: scaleSelected.top - zoomSelected.bottom,
                    actionButtons,
                },
                search: {
                    placeholder: search.placeholder,
                    scrollWidth: searchScrollW,
                    clientWidth: searchClientW,
                },
            };
        }""")
        result['mobileMap'] = mobile_map

        # 2. 移动端 390x844: #photo-preview 收起态 & 展开态（含多行真实较长评分）
        mobile_photo = page_m.evaluate("""async (sampleSrc) => {
            document.getElementById('map-panel').hidden = true;
            const preview = document.getElementById('photo-preview');
            preview.hidden = false;
            const img = document.getElementById('preview-image');
            img.src = sampleSrc;
            await img.decode();
            document.getElementById('photo-caption').textContent = '黄昏 · 五一广场 · 晴日街景';
            const score = document.getElementById('photo-score');
            score.innerHTML =
                '<strong>★★★★★ · 96/100</strong>' +
                '<ul><li>构图 25/25</li><li>光线 24/25</li><li>地标 25/25</li><li>氛围 22/25</li></ul>' +
                '<p>夕阳沿着五一广场中轴线落下，人群与骑行剪影层次清晰，街道透视自然，明暗过渡柔和，是一张很有长沙烟火气的城市纪念照。</p>' +
                '<p class="photo-score-scope">已记录至本次长沙漫游摄影评语，可继续展开装裱明信片选择滤镜与纪念相框。</p>';
            const details = preview.querySelector('details.postcard-custom');
            details.open = false;

            const measureState = () => {
                const pRect = preview.getBoundingClientRect();
                const iRect = img.getBoundingClientRect();
                const style = getComputedStyle(preview);
                const buttons = Array.from(preview.querySelectorAll('.dialog-actions button')).map((b) => {
                    const r = b.getBoundingClientRect();
                    return { id: b.id, top: r.top, bottom: r.bottom, height: r.height };
                });
                return {
                    previewRect: { top: pRect.top, bottom: pRect.bottom, height: pRect.height },
                    overflowY: style.overflowY,
                    scrollHeight: preview.scrollHeight,
                    clientHeight: preview.clientHeight,
                    imgHeight: iRect.height,
                    buttons,
                };
            };

            const collapsed = measureState();

            details.open = true;
            const expandedTop = measureState();
            preview.scrollTop = preview.scrollHeight;
            const expandedScrolled = measureState();
            const quietRect = preview.querySelector('.quiet').getBoundingClientRect();
            const detailsBtnRect = document.getElementById('preview-postcard-preview').getBoundingClientRect();

            // 滚动回操作按钮可见位置，验证三按钮完全可达
            preview.querySelector('.dialog-actions').scrollIntoView({ block: 'nearest' });
            const expandedButtonsVisible = Array.from(preview.querySelectorAll('.dialog-actions button')).map((b) => {
                const r = b.getBoundingClientRect();
                return { id: b.id, top: r.top, bottom: r.bottom, height: r.height };
            });

            return {
                collapsed,
                expandedTop,
                expandedScrolled: {
                    ...expandedScrolled,
                    scrollTop: preview.scrollTop,
                    quietBottom: quietRect.bottom,
                    detailsBtnBottom: detailsBtnRect.bottom,
                    expandedButtonsVisible,
                },
            };
        }""", SAMPLE_SVG_16_9)
        result['mobilePhoto'] = mobile_photo
        ctx_m.close()

        # 3. 桌面端 1280x720: #photo-preview 收起态 & 展开态
        ctx_d, page_d = open_clean_page(browser, 1280, 720, touch=False)
        desktop_photo = page_d.evaluate("""async (sampleSrc) => {
            const preview = document.getElementById('photo-preview');
            preview.hidden = false;
            const img = document.getElementById('preview-image');
            img.src = sampleSrc;
            await img.decode();
            document.getElementById('photo-caption').textContent = '黄昏 · 五一广场 · 晴日街景';
            const score = document.getElementById('photo-score');
            score.innerHTML =
                '<strong>★★★★★ · 96/100</strong>' +
                '<ul><li>构图 25/25</li><li>光线 24/25</li><li>地标 25/25</li><li>氛围 22/25</li></ul>' +
                '<p>夕阳沿着五一广场中轴线落下，人群与骑行剪影层次清晰，街道透视自然，明暗过渡柔和，是一张很有长沙烟火气的城市纪念照。</p>' +
                '<p class="photo-score-scope">已记录至本次长沙漫游摄影评语，可继续展开装裱明信片选择滤镜与纪念相框。</p>';
            const details = preview.querySelector('details.postcard-custom');
            details.open = false;

            const measureState = () => {
                const pRect = preview.getBoundingClientRect();
                const iRect = img.getBoundingClientRect();
                const style = getComputedStyle(preview);
                const buttons = Array.from(preview.querySelectorAll('.dialog-actions button')).map((b) => {
                    const r = b.getBoundingClientRect();
                    return { id: b.id, top: r.top, bottom: r.bottom, height: r.height };
                });
                return {
                    previewRect: { top: pRect.top, bottom: pRect.bottom, height: pRect.height },
                    overflowY: style.overflowY,
                    scrollHeight: preview.scrollHeight,
                    clientHeight: preview.clientHeight,
                    imgHeight: iRect.height,
                    buttons,
                };
            };

            const collapsed = measureState();
            details.open = true;
            const expandedTop = measureState();
            preview.scrollTop = preview.scrollHeight;
            const expandedScrolled = measureState();
            const quietRect = preview.querySelector('.quiet').getBoundingClientRect();
            return {
                collapsed,
                expandedTop,
                expandedScrolled: { ...expandedScrolled, quietBottom: quietRect.bottom },
            };
        }""", SAMPLE_SVG_16_9)
        result['desktopPhoto'] = desktop_photo
        ctx_d.close()

        print(json.dumps(result, ensure_ascii=False))
    finally:
        browser.close()
`;

  const raw = execFileSync('python', ['-c', pythonScript, indexHtmlPath], {
    encoding: 'utf8',
    timeout: 45_000,
  });
  const metrics = JSON.parse(raw.trim());

  // 1. 移动端 390×844 地图占比
  assert.ok(
    metrics.mobileMap.unselected.ratio >= 0.44 && metrics.mobileMap.unselected.ratio <= 0.48,
    `未选中 .map-view 占比应落在 0.44..0.48，实测=${metrics.mobileMap.unselected.ratio.toFixed(4)}`,
  );
  assert.ok(
    metrics.mobileMap.selected.ratio >= 0.38 && metrics.mobileMap.selected.ratio <= 0.42,
    `选中后 .map-view 占比应落在 0.38..0.42，实测=${metrics.mobileMap.selected.ratio.toFixed(4)}`,
  );

  // 2. .map-zoom 底边 < 比例尺顶边（间距 >= 8px，零重叠）
  assert.ok(
    metrics.mobileMap.unselected.zoomScaleGap >= 8,
    `未选中态 .map-zoom 与比例尺间距应 >= 8px，实测=${metrics.mobileMap.unselected.zoomScaleGap.toFixed(2)}px`,
  );
  assert.ok(
    metrics.mobileMap.selected.zoomScaleGap >= 8,
    `选中态 .map-zoom 与比例尺间距应 >= 8px，实测=${metrics.mobileMap.selected.zoomScaleGap.toFixed(2)}px`,
  );

  // 3. .poi-detail-actions 内所有按钮 bottom <= 844（零裁切）
  assert.ok(metrics.mobileMap.selected.actionButtons.length >= 3, '应存在详情操作按钮');
  for (const btn of metrics.mobileMap.selected.actionButtons) {
    assert.ok(btn.height > 0, `按钮 ${btn.text} 高度应 > 0`);
    assert.ok(btn.bottom <= 844, `按钮 ${btn.text} bottom=${btn.bottom.toFixed(2)} 超出 844 视口`);
  }

  // 4. #poi-search 占位符 scrollWidth <= clientWidth + 1（零溢出）
  assert.ok(
    metrics.mobileMap.search.scrollWidth <= metrics.mobileMap.search.clientWidth + 1,
    `#poi-search 占位符溢出: scrollWidth=${metrics.mobileMap.search.scrollWidth}, clientWidth=${metrics.mobileMap.search.clientWidth}`,
  );

  // 5. #photo-preview 移动端 390×844 收起 / 展开双态
  const mp = metrics.mobilePhoto;
  assert.ok(mp.collapsed.imgHeight >= 150, `移动端收起态图片高应 >= 150px，实测=${mp.collapsed.imgHeight.toFixed(2)}px`);
  assert.equal(mp.collapsed.buttons.length, 3, '移动端收起态应包含 3 个操作按钮');
  for (const btn of mp.collapsed.buttons) {
    assert.ok(btn.bottom <= 844, `移动端收起态按钮 ${btn.id} bottom=${btn.bottom.toFixed(2)} 超出 844`);
    assert.ok(btn.bottom <= mp.collapsed.previewRect.bottom + 1, `移动端收起态按钮 ${btn.id} 超出弹窗底边`);
  }

  assert.equal(mp.expandedTop.overflowY, 'auto', '移动端展开态 #photo-preview overflowY 必须为 auto');
  assert.ok(
    mp.expandedTop.imgHeight >= 150,
    `移动端展开态图片不得被压扁（应 >= 150px），实测=${mp.expandedTop.imgHeight.toFixed(2)}px`,
  );
  assert.ok(
    mp.expandedScrolled.quietBottom <= mp.expandedScrolled.previewRect.bottom + 1,
    `移动端展开滚到底部后 .quiet 应完整落于弹窗内，实测 quietBottom=${mp.expandedScrolled.quietBottom.toFixed(2)}, previewBottom=${mp.expandedScrolled.previewRect.bottom.toFixed(2)}`,
  );
  assert.ok(
    mp.expandedScrolled.detailsBtnBottom <= mp.expandedScrolled.previewRect.bottom + 1,
    `移动端展开滚到底部后明信片预览按钮应完整落于弹窗内`,
  );
  for (const btn of mp.expandedScrolled.expandedButtonsVisible) {
    assert.ok(btn.top >= mp.expandedScrolled.previewRect.top - 1 && btn.bottom <= 844, `移动端展开态按钮 ${btn.id} 滚动后应完整可达`);
  }

  // 6. #photo-preview 桌面端 1280×720 收起 / 展开双态
  const dp = metrics.desktopPhoto;
  assert.equal(dp.collapsed.overflowY, 'auto', '桌面端 #photo-preview overflowY 必须为 auto');
  assert.ok(dp.collapsed.imgHeight >= 150, `桌面端收起态图片高应 >= 150px，实测=${dp.collapsed.imgHeight.toFixed(2)}px`);
  for (const btn of dp.collapsed.buttons) {
    assert.ok(btn.bottom <= 720, `桌面端收起态按钮 ${btn.id} bottom=${btn.bottom.toFixed(2)} 超出 720`);
  }
  assert.ok(dp.expandedTop.imgHeight >= 150, `桌面端展开态图片高应 >= 150px，实测=${dp.expandedTop.imgHeight.toFixed(2)}px`);
  assert.ok(
    dp.expandedScrolled.quietBottom <= dp.expandedScrolled.previewRect.bottom + 1 &&
      dp.expandedScrolled.quietBottom <= 720,
    `桌面端展开滚到底部后内容应完整可达，实测 quietBottom=${dp.expandedScrolled.quietBottom.toFixed(2)}`,
  );
});

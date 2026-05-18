/**
 * 底栏导航：挂在场景里的 `BottomNav` 节点上，与同级 `MainPages` 联动切页。
 */
import { _decorator, Button, Component, Label, Layout, Node, Size, Sprite, SpriteFrame, UITransform } from 'cc';
import { FightBattleEntryContext } from '../fight/FightBattleEntryContext';
import { FightStageController } from '../fight/FightStageController';

const { ccclass, property } = _decorator;

// 单个底栏按钮：按钮节点名 → 对应要显示的页面节点名（均为 MainPages 下的子节点名）
type NavEntry = { btn: string; page: string };

@ccclass('BottomNavBar')
export class BottomNavBar extends Component {
    // --- Inspector 可配：场景节点名 / 资源引用（改 Prefab 结构时主要改这里）---

    @property({ tooltip: '与 BottomNav 同级的页面容器节点名' })
    mainPagesNodeName = 'MainPages';

    @property({ tooltip: '进入时默认显示的页面节点名（MainPages 子节点）' })
    defaultPageName = 'PageFight';

    @property({ tooltip: '再次点关闭态按钮时，回到并重置的页面名' })
    resetPageName = 'PageFight';

    @property({
        tooltip: '进入场景时默认页对应底栏是否立刻显示关闭态；建议关',
    })
    showCloseVisualOnStartup = false;

    @property({ type: SpriteFrame, tooltip: '无 CloseIcon 时：选中把 Icon 的 SpriteFrame 换成此图' })
    closeSpriteFrame: SpriteFrame | null = null;

    @property({ tooltip: '按钮子节点：导航图标节点名' })
    navIconChildName = 'Icon';

    @property({ tooltip: '按钮子节点：文字节点名（选中时隐藏整节点）' })
    navLabelChildName = 'Label';

    @property({ tooltip: 'PageFight 中用于显示动作文案的节点名（需 Label 组件）' })
    fightPageLabelNodeName = 'Label';

    @property({ tooltip: '进入 Fight 选中态时，PageFight 文案' })
    fightPageSelectedText = '开始荡妖';

    @property({ tooltip: 'BtnFight 子节点：离开 Fight 页时显示的额外图标节点名（可选）' })
    fightExtraIconChildName = 'ExtraIcon';

    @property({ tooltip: '按钮子节点：关闭图标节点名（可选，与 closeSpriteFrame 二选一）' })
    navCloseChildName = 'CloseIcon';

    @property({
        tooltip:
            '底栏按钮节点名：根据子节点 UIT 外包扩展点击区（解决图标凸出导航条后上半截点不到、事件穿透到下层页）',
    })
    expandHitByChildrenButtonName = 'BtnFight';

    @property({ tooltip: '扩展点击区相对子节点外包盒的边距（像素）' })
    expandHitPaddingPx = 12;

    // --- 固定导航表（编译期常量；若要动态增删页需改成可配置或运行时组装）---

    private readonly nav: NavEntry[] = [
        { btn: 'BtnCamp', page: 'PageCamp' },
        { btn: 'BtnSkills', page: 'PageSkills' },
        { btn: 'BtnFight', page: 'PageFight' },
        { btn: 'BtnAdventure', page: 'PageAdventure' },
        { btn: 'BtnShop', page: 'PageShop' },
    ];

    // --- 运行时状态 ---

    /** MainPages 根节点缓存 */
    private pagesRoot: Node | null = null;
    /** 已绑定点击的按钮节点，用于等分宽度 */
    private readonly boundButtons: Node[] = [];
    /** 上次记录的底栏总宽，用于避免每帧无意义 setContentSize */
    private lastNavWidth = -1;
    /** 各按钮 Icon 的原始 SpriteFrame，切「关闭态」图后要能还原 */
    private readonly originalIconFrames = new Map<string, SpriteFrame | null>();
    /** PageFight 里 Label 的初始文案，只在首次读到时缓存 */
    private originalFightPageText: string | null = null;
    /** 当前激活的页面名（MainPages 子节点 name） */
    private currentPageName: string | null = null;
    /**
     * 底栏视觉模式：`selected` = 当前页对应按钮高亮；`allNormal` = 全部显示未选中样式（例如启动时）。
     */
    private currentStripMode: 'selected' | 'allNormal' = 'allNormal';
    /**
     * 荡妖二次态：已在 PageFight 时第一次点「荡妖」后为 true，用于区分「仅选中」与「已点开始荡妖」。
     * 与 `applyTabVisuals` 里 BtnFight 的特殊判断联动。
     */
    private fightArmed = false;
    /** 每个按钮名 → 点击回调，供 onDestroy 里按名解绑，避免泄漏或重复绑定 */
    private readonly _navClickByBtn = new Map<string, () => void>();

    onLoad() {
        const parent = this.node.parent;
        this.pagesRoot = parent?.getChildByName(this.mainPagesNodeName) ?? null;
        this.bindNavButtons();
        this.updateButtonWidths();
        this.showDefaultPage();
    }

    /** 已在荡妖页时首次点荡妖 → 进入「开始荡妖」，通知战斗舞台开始右移 */
    private notifyFightMarchStart() {
        FightBattleEntryContext.beginDangyao('PageFight');
        const page = this.pagesRoot?.getChildByName('PageFight');
        page?.getComponentInChildren(FightStageController)?.startMarch();
    }

    /**
     * 战败关闭弹窗：回到本次战斗入口（未 armed、舞台 reset、主角复活）。
     * @param entryPageName 留空则用 `FightBattleEntryContext`（荡妖 PageFight / 副本 PageAdventure 等）
     */
    exitFightToEntryAfterDefeat(entryPageName?: string) {
        const target = entryPageName?.trim() || FightBattleEntryContext.entryPageName || this.resetPageName;
        this.fightArmed = false;

        const root = this.pagesRoot;
        if (!root) return;

        const fightPage = root.getChildByName('PageFight');
        if (fightPage) {
            this.invokeResetHooks(fightPage);
        }

        this.showPage(target, { startupDefault: true });
    }

    /**
     * 组件销毁时必须 off 掉 on 注册的点击，否则切场景后仍可能收到事件或持有无效引用。
     * `Button.EventType.CLICK` 与注册时传入的 `this` 作上下文，须与 on 时一致。
     */
    onDestroy() {
        for (const [btnName, handler] of this._navClickByBtn) {
            const n = this.node.isValid ? this.node.getChildByName(btnName) : null;
            if (!n?.isValid) continue;
            const button = n.getComponent(Button) ?? n.getComponentInChildren(Button);
            if (!button) continue;
            button.node.off(Button.EventType.CLICK, handler, this);
        }
        this._navClickByBtn.clear();
    }

    /** 底栏宽度会随窗口变化时，每帧尝试均分按钮宽度（内部有宽度变化检测，不会每帧乱 set） */
    update() {
        this.updateButtonWidths();
    }

    /**
     * 为 nav 表里每个按钮找 `Button`，绑定到统一入口 `onNavTap(page)`。
     * 使用箭头函数包一层 `( ) => this.onNavTap(page)` 以固定各按钮对应的 page 闭包值。
     */
    private bindNavButtons() {
        this.boundButtons.length = 0;
        this._navClickByBtn.clear();

        for (const { btn, page } of this.nav) {
            const n = this.node.getChildByName(btn);
            if (!n) continue;
            this.boundButtons.push(n);

            const button = n.getComponent(Button) ?? n.getComponentInChildren(Button);
            if (!button) {
                console.warn(
                    `[BottomNav] 按钮节点「${btn}」上未找到 cc.Button（请在编辑器为该节点或其子节点添加 Button），已跳过点击绑定`,
                );
                continue;
            }
            if (!button.target) {
                button.target = button.node;
            }
            button.interactable = true;
            const targetNode = button.node;
            const handler = () => this.onNavTap(page);
            this._navClickByBtn.set(btn, handler);
            targetNode.off(Button.EventType.CLICK, handler, this);
            targetNode.on(Button.EventType.CLICK, handler, this);
        }
    }

    /**
     * 导航点击主状态机（与 `fightArmed` / `currentStripMode` 强相关）：
     * 1) 已在 PageFight 且未 armed：武装 + 换视觉 + 通知战斗开始位移；
     * 2) 再点当前已选中的 tab：重置到 resetPage（默认荡妖）；
     * 3) 从其它页点回 Fight：先重置 Fight 页再按后续逻辑走；
     * 4) 其它：清 armed、切页。
     */
    private onNavTap(targetPage: string) {
        const isFight = targetPage === 'PageFight';

        if (isFight && this.currentPageName === 'PageFight' && !this.fightArmed) {
            this.fightArmed = true;
            this.applyTabVisuals('PageFight', 'selected');
            this.notifyFightMarchStart();
            return;
        }

        if (this.currentPageName === targetPage && this.currentStripMode === 'selected') {
            this.resetFightPageToInitialState();
            return;
        }

        if (isFight && this.currentPageName !== 'PageFight') {
            this.resetFightPageToInitialState();
            return;
        }

        this.fightArmed = false;
        this.showPage(targetPage);
    }

    private showDefaultPage() {
        const root = this.pagesRoot;
        if (root?.getChildByName(this.defaultPageName)) {
            this.showPage(this.defaultPageName, { startupDefault: true });
            return;
        }
        const first = this.nav.find(({ btn }) => this.node.getChildByName(btn));
        if (first) this.showPage(first.page, { startupDefault: true });
    }

    /**
     * 只激活 `pageName` 对应子页，其余 `MainPages` 子节点 active=false。
     * `opts.startupDefault`：首次进场景时是否强制底栏「全未选中」视觉（见 `showCloseVisualOnStartup`）。
     */
    private showPage(pageName: string, opts?: { startupDefault?: boolean }) {
        if (!this.pagesRoot) return;
        for (const child of this.pagesRoot.children) {
            child.active = child.name === pageName;
        }
        this.currentPageName = pageName;
        const stripAllNormal = Boolean(opts?.startupDefault && !this.showCloseVisualOnStartup);
        this.applyTabVisuals(pageName, stripAllNormal ? 'allNormal' : 'selected');
    }

    /** 回到 reset 页并触发子树里可选的 `resetToInitialState()`（鸭子类型，无接口约束） */
    private resetFightPageToInitialState() {
        const root = this.pagesRoot;
        if (!root) return;
        const page = root.getChildByName(this.resetPageName);
        if (!page) return;

        this.fightArmed = false;
        this.showPage(this.resetPageName, { startupDefault: true });
        page.active = false;
        page.active = true;
        this.invokeResetHooks(page);
    }

    /**
     * 遍历子树组件，若存在 `resetToInitialState` 方法则调用。
     * `(comp as unknown as { ... })`：TS 不识别动态方法名时的窄化写法，运行时仍靠 typeof 检查。
     */
    private invokeResetHooks(pageNode: Node) {
        const components = pageNode.getComponentsInChildren(Component);
        for (const comp of components) {
            const hook = (comp as unknown as { resetToInitialState?: () => void }).resetToInitialState;
            if (typeof hook === 'function') {
                hook.call(comp);
            }
        }
    }

    /**
     * 根据选中页与条带模式，切换五个按钮的 Icon / CloseIcon / Label / Fight 额外图标显隐。
     * 分支：优先 CloseIcon 子节点方案；否则用 `closeSpriteFrame` 换主 Icon；再否则尽量保持原样。
     */
    private applyTabVisuals(selectedPage: string, stripMode: 'selected' | 'allNormal') {
        this.currentStripMode = stripMode;
        for (const { btn, page } of this.nav) {
            const btnNode = this.node.getChildByName(btn);
            if (!btnNode) continue;

            const isFightButton = btn === 'BtnFight';
            const selected = stripMode === 'selected' && page === selectedPage && (!isFightButton || this.fightArmed);
            const iconNode = btnNode.getChildByName(this.navIconChildName);
            const { node: labelNode } = this.resolveLabelTarget(btnNode);
            const closeNode = btnNode.getChildByName(this.navCloseChildName);
            const iconSprite = iconNode?.getComponent(Sprite);
            const fightExtraNode = isFightButton ? btnNode.getChildByName(this.fightExtraIconChildName) : null;
            const showFightExtra = Boolean(isFightButton && selectedPage !== 'PageFight');

            if (closeNode) {
                if (iconNode) iconNode.active = !selected && !showFightExtra;
                if (labelNode) labelNode.active = isFightButton ? true : !selected;
                closeNode.active = selected || (isFightButton && showFightExtra && !fightExtraNode);
                if (fightExtraNode) fightExtraNode.active = showFightExtra;
                if (iconSprite && this.originalIconFrames.has(btn)) {
                    iconSprite.spriteFrame = this.originalIconFrames.get(btn) ?? null;
                }
                continue;
            }

            if (this.closeSpriteFrame && iconSprite) {
                if (!this.originalIconFrames.has(btn)) {
                    this.originalIconFrames.set(btn, iconSprite.spriteFrame);
                }
                if (labelNode) labelNode.active = isFightButton ? true : !selected;
                if (iconNode) iconNode.active = true;
                if (fightExtraNode) fightExtraNode.active = showFightExtra;
                iconSprite.spriteFrame = selected || showFightExtra ? this.closeSpriteFrame : (this.originalIconFrames.get(btn) ?? null);
                continue;
            }

            if (labelNode) labelNode.active = true;
            if (iconNode) iconNode.active = true;
            if (fightExtraNode) fightExtraNode.active = showFightExtra;
            if (iconSprite && this.originalIconFrames.has(btn)) {
                iconSprite.spriteFrame = this.originalIconFrames.get(btn) ?? null;
            }
        }
        this.updateFightPageLabelBySelection(selectedPage, stripMode);
    }

    /** PageFight 内提示文案：武装后显示「开始荡妖」，否则恢复进场景时缓存的原文 */
    private updateFightPageLabelBySelection(selectedPage: string, stripMode: 'selected' | 'allNormal') {
        const root = this.pagesRoot;
        if (!root) return;
        const fightPage = root.getChildByName('PageFight');
        if (!fightPage) return;

        const target = this.resolveLabelInPage(fightPage);
        if (!target) return;

        if (this.originalFightPageText === null) {
            this.originalFightPageText = target.string;
        }

        const fightSelected = selectedPage === 'PageFight' && stripMode === 'selected' && this.fightArmed;
        target.string = fightSelected ? this.fightPageSelectedText : (this.originalFightPageText ?? target.string);
    }

    /** 优先同名子节点上的 Label；否则退化为子树中第一个 Label */
    private resolveLabelTarget(btnNode: Node): { node: Node | null; label: Label | null } {
        const namedNode = btnNode.getChildByName(this.navLabelChildName);
        const namedLabel = namedNode?.getComponent(Label) ?? null;
        if (namedNode && namedLabel) {
            return { node: namedNode, label: namedLabel };
        }

        const fallbackLabel = btnNode.getComponentInChildren(Label);
        if (fallbackLabel) {
            return { node: fallbackLabel.node, label: fallbackLabel };
        }
        return { node: null, label: null };
    }

    /** 在页面子树中解析 Fight 页顶栏文案用 Label */
    private resolveLabelInPage(pageNode: Node): Label | null {
        const byName = pageNode.getChildByPath(this.fightPageLabelNodeName) ?? pageNode.getChildByName(this.fightPageLabelNodeName);
        const byNameLabel = byName?.getComponent(Label) ?? null;
        if (byNameLabel) return byNameLabel;
        return pageNode.getComponentInChildren(Label);
    }

    /**
     * 底栏变宽时把每个按钮 UITransform 宽度均分；高度沿用按钮自身或整条导航高度。
     * 若有 `Layout` 组件则 `updateLayout(true)` 强制刷新布局。
     */
    private updateButtonWidths() {
        const navUI = this.node.getComponent(UITransform);
        if (!navUI || this.boundButtons.length === 0) return;

        const w = navUI.width;
        if (w === this.lastNavWidth) return;
        this.lastNavWidth = w;

        const each = w / this.boundButtons.length;
        const navH = navUI.height;

        for (const btn of this.boundButtons) {
            const ui = btn.getComponent(UITransform);
            if (!ui) continue;
            const h = ui.height > 1 ? ui.height : navH;
            ui.setContentSize(new Size(each, h));
            this.expandTabHitAreaToCoverChildren(btn, navH, each);
        }

        const layout = this.node.getComponent(Layout);
        if (layout) layout.updateLayout(true);
    }

    /**
     * 子节点 Icon 等常凸出在底栏条高度之外；Button 命中盒默认等于按钮节点 UITransform，
     * 凸出区域点击会穿透到下层页面。此处用子节点外包盒扩大 UITransform（宽度不小于均分格宽）。
     */
    private expandTabHitAreaToCoverChildren(btnNode: Node, navStripHeight: number, cellWidth: number) {
        const name = this.expandHitByChildrenButtonName;
        if (!name || btnNode.name !== name) return;

        const selfUi = btnNode.getComponent(UITransform);
        if (!selfUi) return;

        let minX = Number.POSITIVE_INFINITY;
        let minY = Number.POSITIVE_INFINITY;
        let maxX = Number.NEGATIVE_INFINITY;
        let maxY = Number.NEGATIVE_INFINITY;
        let any = false;
        const pad = this.expandHitPaddingPx;

        for (const ch of btnNode.children) {
            if (!ch.active) continue;
            const uit = ch.getComponent(UITransform);
            if (!uit) continue;
            const ap = uit.anchorPoint;
            const sx = Math.abs(ch.scale.x) || 1;
            const sy = Math.abs(ch.scale.y) || 1;
            const w = uit.width * sx;
            const h = uit.height * sy;
            const px = ch.position.x;
            const py = ch.position.y;
            const left = px - ap.x * w;
            const right = left + w;
            const bottom = py - ap.y * h;
            const top = bottom + h;
            minX = Math.min(minX, left);
            maxX = Math.max(maxX, right);
            minY = Math.min(minY, bottom);
            maxY = Math.max(maxY, top);
            any = true;
        }
        if (!any) return;

        const needW = Math.max(cellWidth, maxX - minX + 2 * pad);
        const needH = Math.max(navStripHeight, maxY - minY + 2 * pad);
        selfUi.setContentSize(new Size(needW, needH));
    }
}

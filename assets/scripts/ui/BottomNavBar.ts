/**
 * 底栏五键：挂在 `BottomNav`，与同级 `MainPages` 切页；子按钮需自带 `cc.Button`，用 CLICK 绑定。
 * 选中态：CloseIcon 子节点或 `closeSpriteFrame` 换 Icon；Fight 二次点击逻辑见 `onNavTap`。
 */
import { _decorator, Button, Component, Label, Layout, Node, Size, Sprite, SpriteFrame, UITransform } from 'cc';
import { FightStageController } from '../fight/FightStageController';
const { ccclass, property } = _decorator;

type NavEntry = { btn: string; page: string };

@ccclass('BottomNavBar')
export class BottomNavBar extends Component {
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

    private readonly nav: NavEntry[] = [
        { btn: 'BtnCamp', page: 'PageCamp' },
        { btn: 'BtnSkills', page: 'PageSkills' },
        { btn: 'BtnFight', page: 'PageFight' },
        { btn: 'BtnAdventure', page: 'PageAdventure' },
        { btn: 'BtnShop', page: 'PageShop' },
    ];

    private pagesRoot: Node | null = null;
    private readonly boundButtons: Node[] = [];
    private lastNavWidth = -1;
    private readonly originalIconFrames = new Map<string, SpriteFrame | null>();
    private originalFightPageText: string | null = null;
    private currentPageName: string | null = null;
    private currentStripMode: 'selected' | 'allNormal' = 'allNormal';
    private fightArmed = false;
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
        const page = this.pagesRoot?.getChildByName('PageFight');
        page?.getComponentInChildren(FightStageController)?.startMarch();
    }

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

    update() {
        this.updateButtonWidths();
    }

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

    private showPage(pageName: string, opts?: { startupDefault?: boolean }) {
        if (!this.pagesRoot) return;
        for (const child of this.pagesRoot.children) {
            child.active = child.name === pageName;
        }
        this.currentPageName = pageName;
        const stripAllNormal = Boolean(opts?.startupDefault && !this.showCloseVisualOnStartup);
        this.applyTabVisuals(pageName, stripAllNormal ? 'allNormal' : 'selected');
    }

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

    private invokeResetHooks(pageNode: Node) {
        const components = pageNode.getComponentsInChildren(Component);
        for (const comp of components) {
            const hook = (comp as unknown as { resetToInitialState?: () => void }).resetToInitialState;
            if (typeof hook === 'function') {
                hook.call(comp);
            }
        }
    }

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

    private resolveLabelInPage(pageNode: Node): Label | null {
        const byName = pageNode.getChildByPath(this.fightPageLabelNodeName) ?? pageNode.getChildByName(this.fightPageLabelNodeName);
        const byNameLabel = byName?.getComponent(Label) ?? null;
        if (byNameLabel) return byNameLabel;
        return pageNode.getComponentInChildren(Label);
    }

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
        }

        const layout = this.node.getComponent(Layout);
        if (layout) layout.updateLayout(true);
    }
}

import { _decorator, Component, instantiate, Node, Sprite, SpriteFrame } from 'cc';
const { ccclass, property } = _decorator;

type RunPhase = 'idle' | 'heroRun' | 'bgScroll';

/**
 * 挂在战斗舞台 Prefab 根节点（无手指操控）。
 * 1）开始：角色以 marchSpeed 向右走到 marchTargetLocalX（建议约为舞台宽度一半，如 540）；
 * 2）之后角色停在该 X，由 scrollRoot（默认 BattleBg）以 scrollSpeed 向左匀速滚动。
 *
 * 背景建议：BattleBg 用 UITransform 锚点 (0,0.5)，宽=无缝周期 T，节点 x=0 贴舞台左缘；
 * 人物初始 x 应明显小于 marchTargetLocalX。
 * 当 scrollLoopPeriod>0 时会在 onLoad 自动生成双瓦片（BattleBgTrack + BattleBg + BattleBgB），
 * 用「左条移出后接到右条右侧」代替单节点 x+=T，避免整图闪一下。
 */
@ccclass('FightStageController')
export class FightStageController extends Component {
    @property({ type: Node, tooltip: '留空则在子节点中查找名为 Hero 的节点' })
    heroNode: Node | null = null;

    @property({ type: SpriteFrame, tooltip: '角色跑向中线时用的 SpriteFrame（可选）' })
    moveSpriteFrame: SpriteFrame | null = null;

    @property({ tooltip: '角色跑向中线时，本地 X 每秒增加量' })
    marchSpeed = 220;

    @property({
        tooltip:
            '角色停下的本地 X（相对舞台根，锚点在左时约为屏宽一半，如 1080 舞台填 540）。须大于初始站立 x，否则会首帧直接进卷轴',
    })
    marchTargetLocalX = 540;

    @property({ type: Node, tooltip: '留空则查找子节点 BattleBg：卷轴阶段向左平移该节点' })
    scrollRoot: Node | null = null;

    @property({ tooltip: '卷轴阶段背景每秒左移像素（可与 marchSpeed 一致）' })
    scrollSpeed = 220;

    @property({
        tooltip:
            '横向循环周期（像素）。填 0 不循环，用 scrollMinX~scrollMaxX 夹住；填一块「可无缝横向拼接」的条带宽度可做循环卷轴',
    })
    scrollLoopPeriod = 0;

    @property({ tooltip: '不循环时 scrollRoot 最小 x（更负 = 允许卷更久）' })
    scrollMinX = -4000;

    @property({ tooltip: '不循环时 scrollRoot 最大 x（一般为初始 x，常 0）' })
    scrollMaxX = 0;

    @property({ tooltip: '进入卷轴阶段后是否把角色 Sprite 换回待机图（更像原地跑）' })
    useIdleSpriteWhileScrolling = true;

    private _hero: Node | null = null;
    private _sprite: Sprite | null = null;
    private _idleFrame: SpriteFrame | null = null;
    private _phase: RunPhase = 'idle';
    private _playing = false;
    private _idleX = 0;
    private _idleY = 0;
    private _idleZ = 0;
    private _baselineReady = false;
    /** 非循环或尚未拆双瓦片时，平移该节点 */
    private _scroll: Node | null = null;
    /** 循环：轨道节点（可选，用于层级） */
    private _dualTrack: Node | null = null;
    /** 循环：左右两块无缝条，本地 x 由 update 维护 */
    private _dualTiles: [Node, Node] | null = null;
    private _scrollStartX = 0;
    private _dualTileStartX0 = 0;
    private _dualTileStartX1 = 0;

    onLoad() {
        this._hero = this.heroNode ?? this.node.getChildByName('Hero');
        if (!this._hero) {
            this._hero = this.findChildByName(this.node, 'Hero');
        }
        const leaf =
            this.scrollRoot ?? this.node.getChildByName('BattleBg') ?? this.findChildByName(this.node, 'BattleBg');
        this.setupDualScrollTiles(leaf);
        this._sprite = this._hero?.getComponent(Sprite) ?? null;
        if (this._sprite) this._idleFrame = this._sprite.spriteFrame;
    }

    /**
     * scrollLoopPeriod>0：把原单层 BattleBg 收到 BattleBgTrack 下并复制一块拼在右侧，循环时回收左条。
     * 已存在 BattleBgTrack 时只绑定引用。
     */
    private setupDualScrollTiles(leaf: Node | null) {
        this._scroll = null;
        this._dualTrack = null;
        this._dualTiles = null;
        if (!leaf?.isValid) return;
        const T = this.scrollLoopPeriod;
        if (T <= 0.001) {
            this._scroll = leaf;
            return;
        }
        if (leaf.parent?.name === 'BattleBgTrack') {
            const track = leaf.parent;
            const t0 = track.getChildByName('BattleBg') ?? leaf;
            const t1 = track.getChildByName('BattleBgB');
            if (t0?.isValid && t1?.isValid) {
                this._dualTrack = track;
                this._dualTiles = [t0, t1];
            } else {
                this._scroll = leaf;
            }
            return;
        }
        const parent = leaf.parent;
        if (!parent?.isValid) {
            this._scroll = leaf;
            return;
        }
        const idx = leaf.getSiblingIndex();
        const wx = leaf.position.x;
        const wy = leaf.position.y;
        const wz = leaf.position.z;
        const track = new Node('BattleBgTrack');
        track.layer = leaf.layer;
        track.setPosition(wx, wy, wz);
        parent.insertChild(track, idx);
        leaf.removeFromParent();
        track.addChild(leaf);
        leaf.setPosition(0, 0, 0);
        const t1 = instantiate(leaf);
        t1.name = 'BattleBgB';
        track.addChild(t1);
        t1.setPosition(T, 0, 0);
        this._dualTrack = track;
        this._dualTiles = [leaf, t1];
    }

    start() {
        this.captureIdleBaseline();
    }

    onDisable() {
        this._playing = false;
        this._phase = 'idle';
    }

    onEnable() {
        this.scheduleOnce(() => {
            if (!this._hero?.isValid) return;
            if (!this._baselineReady) this.captureIdleBaseline();
            if (!this._playing) this.applyIdlePose();
            if (this._dualTiles) {
                this._scrollStartX = this._dualTrack?.position.x ?? 0;
                this._dualTileStartX0 = this._dualTiles[0].position.x;
                this._dualTileStartX1 = this._dualTiles[1].position.x;
            } else if (this._scroll?.isValid) {
                this._scrollStartX = this._scroll.position.x;
            }
        }, 0);
    }

    /** 底栏：进入「开始荡妖」时调用 */
    startMarch() {
        if (!this._hero?.isValid) return;
        if (!this._baselineReady) this.captureIdleBaseline();
        if (this._dualTiles) {
            this._scrollStartX = this._dualTrack?.position.x ?? 0;
            this._dualTileStartX0 = this._dualTiles[0].position.x;
            this._dualTileStartX1 = this._dualTiles[1].position.x;
        } else if (this._scroll?.isValid) {
            this._scrollStartX = this._scroll.position.x;
        }
        this._playing = true;
        this._phase = 'heroRun';
        if (this._sprite && this.moveSpriteFrame) {
            this._sprite.spriteFrame = this.moveSpriteFrame;
        }
    }

    resetToInitialState() {
        this._playing = false;
        this._phase = 'idle';
        if (!this._hero?.isValid) return;
        this.scheduleOnce(() => {
            if (!this._hero?.isValid) return;
            this.applyIdlePose();
            if (this._dualTiles) {
                const t0 = this._dualTiles[0];
                const t1 = this._dualTiles[1];
                const y0 = t0.position.y;
                const z0 = t0.position.z;
                t0.setPosition(this._dualTileStartX0, y0, z0);
                t1.setPosition(this._dualTileStartX1, y0, z0);
                if (this._dualTrack?.isValid) {
                    const tp = this._dualTrack.position;
                    this._dualTrack.setPosition(this._scrollStartX, tp.y, tp.z);
                }
            } else if (this._scroll?.isValid) {
                const p = this._scroll.position;
                this._scroll.setPosition(this._scrollStartX, p.y, p.z);
            }
        }, 0);
    }

    update(dt: number) {
        if (!this._playing || !this._hero?.isValid) return;
        if (this._phase === 'heroRun') {
            const p = this._hero.position;
            const nx = p.x + this.marchSpeed * dt;
            if (nx >= this.marchTargetLocalX) {
                this._hero.setPosition(this.marchTargetLocalX, p.y, p.z);
                this._phase = 'bgScroll';
                if (this.useIdleSpriteWhileScrolling && this._sprite && this._idleFrame) {
                    this._sprite.spriteFrame = this._idleFrame;
                }
            } else {
                this._hero.setPosition(nx, p.y, p.z);
            }
            return;
        }
        if (this._phase !== 'bgScroll') return;
        const T = this.scrollLoopPeriod;
        const step = this.scrollSpeed * dt;
        if (this._dualTiles?.[0]?.isValid && this._dualTiles[1]?.isValid && T > 0.001) {
            const [a, b] = this._dualTiles;
            const ya = a.position.y;
            const za = a.position.z;
            a.setPosition(a.position.x - step, ya, za);
            b.setPosition(b.position.x - step, ya, za);
            const left = a.position.x <= b.position.x ? a : b;
            const right = left === a ? b : a;
            if (left.position.x + T <= 0) {
                left.setPosition(right.position.x + T, ya, za);
            }
            return;
        }
        if (this._scroll?.isValid) {
            const p = this._scroll.position;
            let nx = p.x - step;
            if (T > 0.001) {
                while (nx < -T) nx += T;
            } else {
                nx = Math.min(this.scrollMaxX, Math.max(this.scrollMinX, nx));
            }
            this._scroll.setPosition(nx, p.y, p.z);
        }
    }

    private captureIdleBaseline() {
        if (!this._hero?.isValid) return;
        const p = this._hero.position;
        this._idleX = p.x;
        this._idleY = p.y;
        this._idleZ = p.z;
        this._sprite = this._hero.getComponent(Sprite);
        if (this._sprite) this._idleFrame = this._sprite.spriteFrame;
        this._baselineReady = true;
        if (this._dualTiles) {
            this._scrollStartX = this._dualTrack?.position.x ?? 0;
            this._dualTileStartX0 = this._dualTiles[0].position.x;
            this._dualTileStartX1 = this._dualTiles[1].position.x;
        } else if (this._scroll?.isValid) {
            this._scrollStartX = this._scroll.position.x;
        }
    }

    private applyIdlePose() {
        if (!this._hero?.isValid) return;
        this._hero.setPosition(this._idleX, this._idleY, this._idleZ);
        if (this._sprite && this._idleFrame) {
            this._sprite.spriteFrame = this._idleFrame;
        }
    }

    private findChildByName(root: Node, name: string): Node | null {
        if (root.name === name) return root;
        for (const c of root.children) {
            const hit = this.findChildByName(c, name);
            if (hit) return hit;
        }
        return null;
    }

}

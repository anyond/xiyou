import { _decorator, Component, instantiate, Node, Prefab, Sprite, SpriteFrame, UITransform, Vec3 } from 'cc';
import { ensureFightCombatConfigLoaded } from './FightCombatConfigLoader';
import { FightEncounterDirector } from './FightEncounterDirector';
import { FightHeroStats, FIGHT_HERO_DIED_EVENT } from './FightHeroStats';
import { FightMobChase } from './FightMobChase';
import { FightMobHpBar } from './FightMobHpBar';
import { attachDefaultFightMobSkillsIfMissing } from './FightMobSpawnDefaults';
import { FightDamageNumbers } from './FightDamageNumbers';
import { FightHeroResourceBars } from './FightHeroResourceBars';
import { FightDefeatPopup } from '../ui/FightDefeatPopup';
import { mobDisplayNameForSpawn } from './FightMobPresentation';
import { FightMobRuntime, FIGHT_MOB_DIED_EVENT } from './FightMobRuntime';
import type { ResolvedFightSkill } from './FightSkillDef';
import { FightMobTier, getCombatRules, getHeroBaseOverride, getMobArchetype } from './FightStatTables';
import type { FightSpawnRequest, ResolvedDangyaoZone } from './FightWaveSpec';
const { ccclass, property } = _decorator;

type RunPhase = 'idle' | 'heroRun' | 'bgScroll';

export type { FightSpawnRequest } from './FightWaveSpec';

/**
 * 挂在战斗舞台 Prefab 根节点（无手指操控）。
 *
 * **须手动挂载的组件**
 * - 本节点（舞台根）：`FightDamageNumbers`（伤害飘字）。
 * - 主角节点 `Hero`：`FightHeroStats`（生命/攻击/MP/急速及飘字锚点等）。
 * - 本节点会自动挂 `FightHeroResourceBars`：沿父链查找 `FightActionZone`（可与本舞台为兄弟）→ `HpBarLeft` / `MpBarRight`，与 `Hero` 上 `FightHeroStats` 同步（无需手拖）。
 *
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

    @property({ type: SpriteFrame, tooltip: '主角死亡时切换的 SpriteFrame（如 hero/raw/die）' })
    heroDieSpriteFrame: SpriteFrame | null = null;

    @property({
        type: SpriteFrame,
        tooltip: '主角待机 SpriteFrame；留空则用进场景时 Hero 上 Sprite 的初始图（captureIdleBaseline）',
    })
    heroIdleSpriteFrame: SpriteFrame | null = null;

    @property({ tooltip: '主角死亡后延迟多少秒再弹出失败界面（先展示死亡贴图）' })
    defeatPopupDelaySec = 0.85;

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

    @property({ type: Prefab, tooltip: '近战小怪预制体（FightMobMelee）' })
    mobMeleePrefab: Prefab | null = null;

    @property({ type: Prefab, tooltip: '远程小怪预制体（FightMobRanged）' })
    mobRangedPrefab: Prefab | null = null;

    @property({ type: Node, tooltip: '留空则查找子节点 MobLayer' })
    mobLayer: Node | null = null;

    @property({ type: Node, tooltip: '留空则在 MobLayer 下查找 MobSpawnRight' })
    mobSpawnRight: Node | null = null;

    @property({
        tooltip:
            '首波延迟（秒）：当 encounter JSON 未写 `firstWaveSpawnDelaySec` 时作为回退；波次逻辑见同节点 `FightEncounterDirector`',
    })
    mobSpawnDelaySec = 2;

    @property({ tooltip: '当前波次小怪等级（FightMobRuntime.configure；后续由 EncounterDirector 覆盖）' })
    mobDefaultLevel = 1;

    @property({
        tooltip:
            '主角攻击距离（世界坐标 X：主角与怪各自 UITransform 外包盒最近边间距 ≤ 此值时视为进入攻击范围，暂停冲刺与卷轴；填 0 关闭。外包盒取怪根+直接子节点 UITransform 并集',
    })
    heroAttackRange = 180;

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

    private _mobLayer: Node | null = null;
    private _mobSpawn: Node | null = null;
    private readonly _mobNodes: Node[] = [];
    private _defeatPopupScheduled = false;

    private readonly _showDefeatPopupDelayed = () => {
        this._defeatPopupScheduled = false;
        if (!this.isValid) return;
        FightDefeatPopup.showDefeat();
    };

    onLoad() {
        this._hero = this.heroNode ?? this.node.getChildByName('Hero');
        if (!this._hero) {
            this._hero = this.findChildByName(this.node, 'Hero');
        }
        const leaf =
            this.scrollRoot ?? this.node.getChildByName('BattleBg') ?? this.findChildByName(this.node, 'BattleBg');
        this.setupDualScrollTiles(leaf);
        this._mobLayer = this.mobLayer ?? this.node.getChildByName('MobLayer') ?? this.findChildByName(this.node, 'MobLayer');
        this._mobSpawn =
            this.mobSpawnRight ?? this._mobLayer?.getChildByName('MobSpawnRight') ?? this.findChildByName(this.node, 'MobSpawnRight');
        this._sprite = this._hero?.getComponent(Sprite) ?? null;
        if (this._sprite) this._idleFrame = this._sprite.spriteFrame;
        if (!this.getComponent(FightEncounterDirector)) {
            this.addComponent(FightEncounterDirector);
        }
        if (!this.getComponent(FightDamageNumbers)) {
            console.warn('[FightStageController] 请在战斗舞台根节点手动添加组件 FightDamageNumbers，否则受伤无飘字。');
        }
        if (this._hero?.isValid && !this._hero.getComponent(FightHeroStats)) {
            console.warn('[FightStageController] 请在 Hero 节点手动添加组件 FightHeroStats，否则主角属性与受击逻辑不完整。');
        }
        if (!this.getComponent(FightHeroResourceBars)) {
            this.addComponent(FightHeroResourceBars);
        }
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
        void ensureFightCombatConfigLoaded().then(() => {
            if (this.isValid) {
                this.ensureHeroStats();
                this.bindHeroDiedListener();
            }
        });
        this.captureIdleBaseline();
        this.bindHeroDiedListener();
    }

    onDisable() {
        this.cancelDefeatPopupSchedule();
        this.unbindHeroDiedListener();
        this.getComponent(FightEncounterDirector)?.resetEncounter();
        this._playing = false;
        this._phase = 'idle';
        this.clearSpawnedMobs();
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
        this.cancelDefeatPopupSchedule();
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
        void ensureFightCombatConfigLoaded().then(() => {
            if (this.isValid) this.ensureHeroStats();
        });
        this.ensureHeroStats();
        this.getComponent(FightEncounterDirector)?.beginEncounter();
    }

    /**
     * 技能等外部逻辑改写主角 Sprite 后，应恢复为与当前跑道阶段一致的贴图：
     * 未开战 → 基准待机；跑向中线 → 走路；卷轴阶段则与 `useIdleSpriteWhileScrolling` 一致。
     */
    public isHeroDead(): boolean {
        return this._hero?.getComponent(FightHeroStats)?.isDead ?? false;
    }

    public resolveHeroSpriteFrameAfterSkillCast(): SpriteFrame | null {
        if (this.isHeroDead()) {
            return this.heroDieSpriteFrame ?? this.resolveIdleSpriteFrame();
        }
        if (!this._playing) return this.resolveIdleSpriteFrame();
        if (this._phase === 'heroRun') {
            return this.moveSpriteFrame ?? this.resolveIdleSpriteFrame();
        }
        if (this._phase === 'bgScroll') {
            if (this.useIdleSpriteWhileScrolling) return this.resolveIdleSpriteFrame();
            return this.moveSpriteFrame ?? this.resolveIdleSpriteFrame();
        }
        return this.resolveIdleSpriteFrame();
    }

    /** 战败回到入口或 reset 时强制恢复待机贴图（同步调用） */
    public restoreHeroIdleVisual() {
        if (!this._hero?.isValid) return;
        this._sprite = this._hero.getComponent(Sprite) ?? this._sprite;
        const frame = this.resolveIdleSpriteFrame();
        if (this._sprite && frame) {
            this._sprite.spriteFrame = frame;
        }
    }

    private resolveIdleSpriteFrame(): SpriteFrame | null {
        return this.heroIdleSpriteFrame ?? this._idleFrame;
    }

    resetToInitialState() {
        this.cancelDefeatPopupSchedule();
        this.getComponent(FightEncounterDirector)?.resetEncounter();
        this._playing = false;
        this._phase = 'idle';
        this.clearSpawnedMobs();
        if (this._hero?.isValid) {
            this._hero.getComponent(FightHeroStats)?.reviveForEntry();
            this._hero.getComponent(FightHeroSkills)?.resetForEntry();
            this.restoreHeroIdleVisual();
        }
        if (!this._hero?.isValid) return;
        this.scheduleOnce(() => {
            if (!this._hero?.isValid) return;
            this.applyIdlePose();
            this.restoreHeroIdleVisual();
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
        const combatHold = this.isMobWithinHeroAttackRange();
        this.updateMobChase(dt, combatHold);
        if (this._phase === 'heroRun') {
            if (!combatHold) {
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
            }
            return;
        }
        if (this._phase !== 'bgScroll') return;
        if (combatHold) return;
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
        this.restoreHeroIdleVisual();
    }

    private findChildByName(root: Node, name: string): Node | null {
        if (root.name === name) return root;
        for (const c of root.children) {
            const hit = this.findChildByName(c, name);
            if (hit) return hit;
        }
        return null;
    }

    /**
     * 在 `MobSpawnRight` 锚点与主角 Y 处生成一只怪；由 `FightEncounterDirector` 调用。
     * `prefabKey`：`melee` | `ranged`（与舞台 Inspector 上预制体引用对应）。
     */
    spawnMobFromRequest(req: FightSpawnRequest): Node | null {
        const prefab =
            req.prefabKey === 'melee'
                ? this.mobMeleePrefab
                : req.prefabKey === 'ranged'
                  ? this.mobRangedPrefab
                  : null;
        if (!prefab?.isValid || !this._mobLayer?.isValid || !this._hero?.isValid) return null;
        const base = this.getSpawnBaseLocal();
        const ox = typeof req.xOffset === 'number' ? req.xOffset : 0;
        const localPos = new Vec3(base.x + ox, base.y, base.z);
        const archetypeId = req.archetypeId?.length ? req.archetypeId : req.prefabKey;
        const override =
            typeof req.displayName === 'string' && req.displayName.trim().length > 0
                ? req.displayName.trim()
                : undefined;
        return this.spawnMobInternal(prefab, localPos, archetypeId, req.prefabKey, req.level, req.tier, override);
    }

    private getSpawnBaseLocal(): Vec3 {
        const heroY = this._hero?.position.y ?? 0;
        let spawnX = 1200;
        if (this._mobSpawn?.isValid && this._mobLayer?.isValid) {
            const ui = this._mobLayer.getComponent(UITransform);
            if (ui) {
                const wp = this._mobSpawn.worldPosition;
                const lp = ui.convertToNodeSpaceAR(new Vec3(wp.x, wp.y, wp.z));
                spawnX = lp.x;
            }
        }
        return new Vec3(spawnX, heroY, 0);
    }

    private spawnMobInternal(
        prefab: Prefab,
        localPos: Vec3,
        archetypeId: string,
        prefabKey: string,
        level: number,
        tier: FightMobTier,
        displayNameOverride?: string,
    ): Node | null {
        if (!this._mobLayer?.isValid) return null;
        const n = instantiate(prefab);
        /** 入树前把血条组件挂到 HpBar 子节点，避免与 `FightMobRuntime.onLoad` 抢顺序 */
        this.normalizeMobHpBarOnMob(n);
        this._mobLayer.addChild(n);
        n.setPosition(localPos.x, localPos.y, localPos.z);
        if (!n.getComponent(FightMobChase)) {
            n.addComponent(FightMobChase);
        }
        attachDefaultFightMobSkillsIfMissing(n, prefabKey);
        let rt = n.getComponent(FightMobRuntime);
        if (!rt) {
            rt = n.addComponent(FightMobRuntime);
        }
        const arch = getMobArchetype(archetypeId);
        if (arch) {
            rt.baseMaxHp = arch.baseMaxHp;
            rt.baseAtk = arch.baseAtk;
        }
        const prefabBase = (rt.baseDisplayName ?? '').trim();
        const resolvedBase =
            (displayNameOverride && displayNameOverride.trim()) ||
            prefabBase ||
            mobDisplayNameForSpawn(prefabKey, archetypeId);
        rt.baseDisplayName = resolvedBase;
        rt.configure(level, tier, true);
        n.once(FIGHT_MOB_DIED_EVENT, () => {
            const i = this._mobNodes.indexOf(n);
            if (i >= 0) this._mobNodes.splice(i, 1);
        });
        this._mobNodes.push(n);
        return n;
    }

    /**
     * 将根节点上的 `FightMobHpBar` 迁到子节点 `HpBar`（若存在），便于名称/图标与血条同父级排版。
     */
    private normalizeMobHpBarOnMob(mobRoot: Node) {
        const hpBarNode = mobRoot.getChildByName('HpBar');
        if (!hpBarNode?.isValid) return;
        const onRoot = mobRoot.getComponent(FightMobHpBar);
        if (onRoot?.isValid) {
            const fill = onRoot.fillNode?.isValid ? onRoot.fillNode : hpBarNode.getChildByName('HpFill');
            const nameLabelRef = onRoot.nameLabelNode;
            const fillUi = fill?.getComponent(UITransform);
            const savedMaxFill = onRoot.maxFillWidth;
            onRoot.destroy();
            const bar = hpBarNode.addComponent(FightMobHpBar);
            bar.fillNode = fill;
            bar.nameLabelNode = nameLabelRef;
            /** 与预制体 HpFill 初始宽度一致，避免满血时填充条比底图宽、整条 UI 视觉中心偏移 */
            bar.maxFillWidth = fillUi && fillUi.width > 0 ? fillUi.width : savedMaxFill;
            return;
        }
        if (!hpBarNode.getComponent(FightMobHpBar)) {
            const fill = hpBarNode.getChildByName('HpFill');
            const fillUi = fill?.getComponent(UITransform);
            const bar = hpBarNode.addComponent(FightMobHpBar);
            bar.fillNode = fill;
            bar.maxFillWidth = fillUi && fillUi.width > 0 ? fillUi.width : 196;
        }
    }

    /**
     * 主角节点上须**手动**挂载 `FightHeroStats`。在战斗配置异步加载完成后调用：
     * 应用表 `heroBase` 对基础血攻的覆盖、`applyBattleFromConfig`（MP 上限与急速）、再 `applyStats`（按等级乘算）。
     * 未挂载时本方法直接返回（不自动 addComponent）。
     */
    private ensureHeroStats() {
        if (!this._hero?.isValid) return;
        const h = this._hero.getComponent(FightHeroStats);
        if (!h) return;
        const o = getHeroBaseOverride();
        if (o) {
            if (typeof o.baseMaxHp === 'number') h.baseMaxHp = o.baseMaxHp;
            if (typeof o.baseAtk === 'number') h.baseAtk = o.baseAtk;
        }
        h.applyBattleFromConfig();
        h.applyStats();
    }

    /**
     * 荡妖 encounter：怪等级相对主角波动时取此值；无 `FightHeroStats` 时用 `mobDefaultLevel`。
     */
    getEncounterHeroLevel(): number {
        if (!this._hero?.isValid) return Math.max(1, Math.floor(this.mobDefaultLevel));
        const st = this._hero.getComponent(FightHeroStats);
        if (st) return Math.max(1, Math.floor(st.level));
        return Math.max(1, Math.floor(this.mobDefaultLevel));
    }

    /**
     * 荡妖换区时由导演调用：根据 `backgroundKey` 换底图等（当前为占位，接资源表后实现）。
     */
    applyDangyaoZoneVisuals(zone: Pick<ResolvedDangyaoZone, 'id' | 'displayName' | 'backgroundKey'>): void {
        if (!zone.backgroundKey) return;
        // TODO: resources.load / 换 BattleBg 的 SpriteFrame 或子预制；键与美术资源约定后接表
    }

    /**
     * 世界坐标 X 上「主角外包盒」与「节点外包盒」的最近边距：≤0 为重叠，>0 为分开的像素距离。
     * 合并 `root` 与**直接子节点**上 UITransform 的 getBoundingBoxToWorld（适配根节点框小、子节点 Visual 大的预制体）。
     */
    private getWorldXExtentFromUiBounds(root: Node): { min: number; max: number } {
        let minX = Infinity;
        let maxX = -Infinity;
        const merge = (n: Node) => {
            const ui = n.getComponent(UITransform);
            if (!ui?.isValid) return;
            const r = ui.getBoundingBoxToWorld();
            minX = Math.min(minX, r.xMin);
            maxX = Math.max(maxX, r.xMax);
        };
        merge(root);
        for (const c of root.children) merge(c);
        if (minX === Infinity) {
            const x = root.worldPosition.x;
            return { min: x, max: x };
        }
        return { min: minX, max: maxX };
    }

    /** 仅节点自身 UIT（不含子节点），避免 Hero 根上 UIT 过大时仍把子级大框并进来。 */
    private getWorldXExtentSingleNode(n: Node): { min: number; max: number } {
        const ui = n.getComponent(UITransform);
        if (ui?.isValid) {
            const r = ui.getBoundingBoxToWorld();
            return { min: r.xMin, max: r.xMax };
        }
        const x = n.worldPosition.x;
        return { min: x, max: x };
    }

    /**
     * 主角战斗用 X 外包盒：子节点 `Hitbox`（+一层子 UIT）优先；否则只用根节点自身 UIT，不用「根+子并集」
     * （Hero 常见误把 UIT 设得比立绘大很多，会导致停火/进战距离过早触发）。
     */
    private getHeroCombatWorldXExtent(): { min: number; max: number } {
        if (!this._hero?.isValid) return { min: 0, max: 0 };
        const hit = this._hero.getChildByName('Hitbox');
        if (hit?.isValid && hit.getComponent(UITransform)) {
            return this.getWorldXExtentFromUiBounds(hit);
        }
        return this.getWorldXExtentSingleNode(this._hero);
    }

    /** 两段 X 区间在世界坐标上的间隙（最近边距）；重叠时为负。 */
    private static horizontalWorldGapX(a: { min: number; max: number }, b: { min: number; max: number }): number {
        return Math.max(a.min - b.max, b.min - a.max);
    }

    /** 小怪战斗用 X 外包盒：FightMobChase.hitBoundsNode → 子节点 Hitbox → 根+一层子 UIT 并集 */
    private getMobCombatWorldXExtent(mob: Node): { min: number; max: number } {
        let cfg = mob.getComponent(FightMobChase);
        if (!cfg) cfg = mob.addComponent(FightMobChase);
        if (cfg.hitBoundsNode?.isValid) {
            return this.getWorldXExtentFromUiBounds(cfg.hitBoundsNode);
        }
        const hit = mob.getChildByName('Hitbox');
        if (hit?.isValid && hit.getComponent(UITransform)) {
            return this.getWorldXExtentFromUiBounds(hit);
        }
        return this.getWorldXExtentFromUiBounds(mob);
    }

    /** 任一生存小怪与主角的 X 外包盒最近边距 ≤ heroAttackRange（≤0 关闭） */
    private isMobWithinHeroAttackRange(): boolean {
        return this.hasLivingMobWithinHeroSkillRange(this.heroAttackRange);
    }

    private getHeroCenterWorldX(): number {
        return this._hero?.isValid ? this._hero.worldPosition.x : 0;
    }

    private getHeroFacingSign(): number {
        if (!this._hero?.isValid) return 1;
        const sx = this._hero.worldScale.x;
        return sx >= 0 ? 1 : -1;
    }

    /** 方案 B：以人物中心为原点，`forwardPx` / `radiusPx` 为技能表配置值 */
    private collectMobsForHeroSkill(skill: ResolvedFightSkill): Node[] {
        if (!this._hero?.isValid || skill.targeting.shape === 'around') {
            return this.collectLivingMobsAroundHero(
                skill.targeting.shape === 'around' ? skill.targeting.radiusPx : 0,
            );
        }
        return this.collectLivingMobsForwardFromCenter(skill.targeting.forwardPx);
    }

    private collectLivingMobsForwardFromCenter(forwardPx: number): Node[] {
        const R = forwardPx;
        if (R <= 0.001 || !this._hero?.isValid) return [];
        const cx = this.getHeroCenterWorldX();
        const sign = this.getHeroFacingSign();
        const out: Node[] = [];
        for (const mob of this._mobNodes) {
            if (!mob?.isValid) continue;
            const rt = mob.getComponent(FightMobRuntime);
            if (rt && rt.currentHp <= 0) continue;
            const mobX = this.getMobCombatWorldXExtent(mob);
            const inRange =
                sign > 0 ? mobX.max >= cx && mobX.min <= cx + R : mobX.min <= cx && mobX.max >= cx - R;
            if (inRange) out.push(mob);
        }
        return out;
    }

    private collectLivingMobsAroundHero(radiusPx: number): Node[] {
        const R = radiusPx;
        if (R <= 0.001 || !this._hero?.isValid) return [];
        const cx = this.getHeroCenterWorldX();
        const heroPoint = { min: cx, max: cx };
        const out: Node[] = [];
        for (const mob of this._mobNodes) {
            if (!mob?.isValid) continue;
            const rt = mob.getComponent(FightMobRuntime);
            if (rt && rt.currentHp <= 0) continue;
            const mobX = this.getMobCombatWorldXExtent(mob);
            if (FightStageController.horizontalWorldGapX(heroPoint, mobX) <= R) out.push(mob);
        }
        return out;
    }

    public hasTargetForHeroSkill(skill: ResolvedFightSkill): boolean {
        return this.collectMobsForHeroSkill(skill).length > 0;
    }

    public applyHeroSkillDamage(skill: ResolvedFightSkill, damage: number) {
        if (this.isHeroDead() || damage <= 0) return;
        const raw = Math.max(1, Math.round(damage));
        const showFull = getCombatRules().damageNumbersShowFullExpected;
        for (const mob of this.collectMobsForHeroSkill(skill)) {
            mob.getComponent(FightMobRuntime)?.takeDamage(raw, showFull ? { displayAmount: raw } : undefined);
        }
    }

    public applyHeroSkillCcStun(_skill: ResolvedFightSkill, _durationSec: number) {
        // TODO: 控制状态组件接入后在此施加眩晕
    }

    /** 突进一小步；`pushEnemies` 时同向推动范围内小怪 */
    public applyHeroDashStep(stepPx: number, pushEnemies: boolean, rangePx: number) {
        if (!this._hero?.isValid || stepPx <= 1e-4) return;
        const sign = this.getHeroFacingSign();
        const dx = sign * stepPx;
        const wp = this._hero.worldPosition;
        this._hero.setWorldPosition(wp.x + dx, wp.y, wp.z);
        if (!pushEnemies) return;
        for (const mob of this.collectLivingMobsForwardFromCenter(rangePx)) {
            const mw = mob.worldPosition;
            mob.setWorldPosition(mw.x + dx, mw.y, mw.z);
        }
    }

    public hasTargetForMobSkill(mob: Node | null, skill: ResolvedFightSkill): boolean {
        if (!mob?.isValid || !this._hero?.isValid) return false;
        const rangePx = skill.targeting.shape === 'forward' ? skill.targeting.forwardPx : skill.targeting.radiusPx;
        if (rangePx <= 0) return false;
        return this.isHeroWithinMobSkillRange(mob, rangePx);
    }

    public applyMobSkillDamage(mob: Node | null, skill: ResolvedFightSkill, damage: number) {
        if (this.isHeroDead() || !mob?.isValid || damage <= 0) return;
        const rangePx = skill.targeting.shape === 'forward' ? skill.targeting.forwardPx : skill.targeting.radiusPx;
        if (!this.isHeroWithinMobSkillRange(mob, rangePx)) return;
        const raw = Math.max(1, Math.round(damage));
        const showFull = getCombatRules().damageNumbersShowFullExpected;
        this._hero.getComponent(FightHeroStats)?.takeDamage(raw, showFull ? { displayAmount: raw } : undefined);
    }

    /** 与 `isMobWithinHeroAttackRange` 相同，供小怪 AI（如 `FightMobSkills`）判断是否在接战距离 */
    public isMobEngagedWithHero(): boolean {
        return this.isMobWithinHeroAttackRange();
    }

    /** 荡妖/战斗是否已开始（底栏「开始荡妖」后为 true） */
    public isBattlePlaying(): boolean {
        return this._playing;
    }

    /**
     * 小怪→主角：世界 X 上怪与主角 UIT 外包盒最近边距 ≤ `rangeX`。
     * 与主角打怪的 `hasLivingMobWithinHeroSkillRange` 互为对偶判定。
     */
    public isHeroWithinMobSkillRange(mob: Node | null, rangeX: number): boolean {
        if (!mob?.isValid || !this._hero?.isValid || rangeX <= 0) return false;
        const heroX = this.getHeroCombatWorldXExtent();
        const mobX = this.getMobCombatWorldXExtent(mob);
        return FightStageController.horizontalWorldGapX(mobX, heroX) <= rangeX;
    }

    /**
     * 在范围内则对主角造成 `damage`（取整，至少 1）；多段技能每段单独调用即可。
     */
    public applyMobSkillDamageToHeroIfInRange(mob: Node | null, rangeX: number, damage: number): void {
        if (this.isHeroDead() || !this._hero?.isValid || damage <= 0 || rangeX <= 0) return;
        if (!this.isHeroWithinMobSkillRange(mob, rangeX)) return;
        const amt = Math.max(1, Math.round(damage));
        this._hero.getComponent(FightHeroStats)?.takeDamage(amt);
    }

    /**
     * 技能用：是否存在「当前 HP>0」且在水平距离内的怪（判定与 `heroAttackRange` 相同，仅半径可配）。
     * `rangeX`：世界坐标下主角与怪 UIT 外包盒最近边距 ≤ 该值即视为在范围内。
     */
    hasLivingMobWithinHeroSkillRange(rangeX: number): boolean {
        return this.collectLivingMobsWithinHeroSkillRange(rangeX).length > 0;
    }

    /**
     * 对范围内存活怪各造成一次 `damage`（取整，至少 1）；范围语义同 `hasLivingMobWithinHeroSkillRange`。
     */
    applyHeroSkillDamageInRange(rangeX: number, damage: number): void {
        if (damage <= 0 || rangeX <= 0) return;
        const amt = Math.max(1, Math.round(damage));
        for (const mob of this.collectLivingMobsWithinHeroSkillRange(rangeX)) {
            mob.getComponent(FightMobRuntime)?.takeDamage(amt);
        }
    }

    private collectLivingMobsWithinHeroSkillRange(rangeX: number): Node[] {
        const R = rangeX;
        if (R <= 0.001 || !this._hero?.isValid) return [];
        const heroX = this.getHeroCombatWorldXExtent();
        const out: Node[] = [];
        for (const mob of this._mobNodes) {
            if (!mob?.isValid) continue;
            const rt = mob.getComponent(FightMobRuntime);
            if (rt && rt.currentHp <= 0) continue;
            const mobX = this.getMobCombatWorldXExtent(mob);
            const gap = FightStageController.horizontalWorldGapX(heroX, mobX);
            if (gap <= R) out.push(mob);
        }
        return out;
    }

    private updateMobChase(dt: number, combatHold: boolean) {
        if (!this._hero?.isValid || this._mobNodes.length === 0) return;
        const heroX = this.getHeroCombatWorldXExtent();
        const heroCenterWx = this._hero.worldPosition.x;
        const bgScrollDx =
            this._phase === 'bgScroll' &&
            !combatHold &&
            this.isBgScrollingActive()
                ? -this.scrollSpeed * dt
                : 0;
        for (let i = this._mobNodes.length - 1; i >= 0; i--) {
            const mob = this._mobNodes[i];
            if (!mob?.isValid) {
                this._mobNodes.splice(i, 1);
                continue;
            }
            const deadRt = mob.getComponent(FightMobRuntime);
            if (deadRt && deadRt.currentHp <= 0) continue;
            let cfg = mob.getComponent(FightMobChase);
            if (!cfg) cfg = mob.addComponent(FightMobChase);
            const speed = Math.max(0, cfg.chaseSpeed);
            const stop = Math.max(1, cfg.chaseStopDistance);
            const mobX = this.getMobCombatWorldXExtent(mob);
            const gap = FightStageController.horizontalWorldGapX(heroX, mobX);
            const mw = mob.worldPosition;
            const dx = heroCenterWx - mw.x;
            let nx = mw.x + bgScrollDx;
            if (speed > 0 && gap > stop) {
                const step = Math.min(speed * dt, gap - stop);
                const sign = dx > 0 ? 1 : -1;
                nx += sign * step;
            }
            mob.setWorldPosition(nx, mw.y, mw.z);
        }
    }

    /** 与 update 卷轴分支一致：有在滚的底图时才对小怪做卷轴补偿 */
    private isBgScrollingActive(): boolean {
        const T = this.scrollLoopPeriod;
        if (this._dualTiles?.[0]?.isValid && this._dualTiles[1]?.isValid && T > 0.001) return true;
        if (this._scroll?.isValid) return true;
        return false;
    }

    private bindHeroDiedListener() {
        if (!this._hero?.isValid) return;
        const her = this._hero.getComponent(FightHeroStats);
        if (!her) return;
        her.node.off(FIGHT_HERO_DIED_EVENT, this.onHeroDied, this);
        her.node.on(FIGHT_HERO_DIED_EVENT, this.onHeroDied, this);
    }

    private unbindHeroDiedListener() {
        if (!this._hero?.isValid) return;
        const her = this._hero.getComponent(FightHeroStats);
        her?.node.off(FIGHT_HERO_DIED_EVENT, this.onHeroDied, this);
    }

    private onHeroDied() {
        if (!this.isValid || this._defeatPopupScheduled) return;
        this._playing = false;
        this._phase = 'idle';
        this.getComponent(FightEncounterDirector)?.endEncounterOnHeroDefeat();
        if (this._sprite && this.heroDieSpriteFrame) {
            this._sprite.spriteFrame = this.heroDieSpriteFrame;
        }

        const delay = Math.max(0, this.defeatPopupDelaySec);
        if (delay <= 1e-4) {
            FightDefeatPopup.showDefeat();
            return;
        }
        this._defeatPopupScheduled = true;
        this.unschedule(this._showDefeatPopupDelayed);
        this.scheduleOnce(this._showDefeatPopupDelayed, delay);
    }

    private cancelDefeatPopupSchedule() {
        this.unschedule(this._showDefeatPopupDelayed);
        this._defeatPopupScheduled = false;
    }

    private clearSpawnedMobs() {
        if (!this._mobLayer?.isValid) {
            this._mobNodes.length = 0;
            return;
        }
        for (const c of this._mobLayer.children) {
            if (c.name === 'MobSpawnRight') continue;
            c.destroy();
        }
        this._mobNodes.length = 0;
    }
}

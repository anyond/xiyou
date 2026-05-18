# 战斗刷怪与波次：荡妖 / 副本 设计备忘

本文档固化已确认的产品与技术方案，供后续实现 **导演（Encounter）+ WaveSpec**、副本与 Boss 时对照。

---

## 1. 已确认的主线架构

- **导演（Encounter Runner）**：负责读配置、决定「何时、刷什么、带什么档位」；向舞台申请在 `MobLayer` 下实例化。
- **WaveSpec（波次配置）**：描述单波或整关的随机池、数量范围、强制单位、Boss 等；荡妖与副本共用同一套 **schema**，不同 **配置实例**。
- **怪物预制体不变**：通过运行时 **Tier / 指定精英规则** 叠加 **血量、攻击倍率** 与 **血条皮肤**（发光边、左侧骷髅图标等）。

`FightStageController` 继续负责卷轴、主角、追击/停战、清场；刷怪逻辑从舞台中 **委托给导演**，避免单类膨胀。

---

## 2. 荡妖模式：清完再刷下一波

- **触发下一波的条件**：当前波登记在案的怪物 **全部死亡（或离场）** 后，才进入「下一波」的计时/立即刷新（具体间隔可配置，例如 0s 或 1s 间隔）。
- **状态机要点**：维护 `currentWaveIndex`、`aliveMobCount` 或监听死亡事件；波内无怪 → `advanceWave()` → 读下一条 `WaveSpec`（荡妖可为同一条循环配置）。
- **与现有 `clearSpawnedMobs` 的关系**：重置关卡时导演与舞台一起清状态；仅「荡妖重开」时清怪 + 导演波次归零。

---

## 3. 随机种类与数量

- **数量**：每波 `countMin`～`countMax`（闭区间随机整数）。
- **种类**：`entries[]`：`{ prefabKey 或 prefabRef, weight }`，**按权重有放回抽取**（即允许 **同波两只相同精英/相同种类**）。
- **实现注意**：每抽一只就 `weightedRandom()` 一次；不要误用「不放回」导致池枯竭或分布与策划表不一致。

---

## 4. 档位（Tier）与「指定精英」正交

### 4.1 普通随机档：精英 / 勇士（暂定两档）

- **精英**：较高血量、攻击倍率；血条 **发光边框 + 左侧骷髅图标 A**（具体资源由美术定）。
- **勇士**（或译名「冠军」）：倍率高于精英；**边框 + 骷髅图标 B** 与精英区分。

随机小怪在实例化后 **roll 档位**（如 `eliteChance` / `championChance`，或统一 `tierWeights`），再 `applyTier(mob, tier)`。

### 4.2 更多等级命名推荐（便于以后扩展表）

在「精英 / 勇士」之上可预留命名（倍率由表驱动，不必一次全实现）：

| 内部枚举名（示例） | 中文参考 | 用途简述 |
|-------------------|----------|----------|
| `Normal` | 普通 | 默认 |
| `Elite` | 精英 | 首档强化 |
| `Champion` | 勇士 / 冠军 | 二档强化 |
| `Overlord` | 统领 | 高三档或小 Boss 前精英 |
| `Mythic` | 史诗 | 活动 / 高难度 |
| `Boss` | Boss | 关底（可与普通 Boss 节点共用逻辑，属性单独表） |

**建议**：表结构用 **字符串 key + 数值列**（`hpMul`, `atkMul`, `hpBarStyleId`），代码里枚举与 key 映射，避免以后加档改枚举大爆炸。

### 4.3 「指定精英 ID」不共用 Tier 体系

- **指定精英**：配置里表达为 **「某怪物 ID（或 prefabKey）+ 要求为精英或勇士（或未来其它档）」**，与「本波随机 roll 出来的 tier」**分开字段**。
- **语义**：例如 `forced: { mobId: "WolfAlpha", tier: Champion }` —— 强制刷一只 **狼型怪**，且 **必须是勇士档**；不是「随机到勇士再映射到某 ID」。
- **实现**：先处理 `forcedSpawns[]`，再生成随机列表；或先随机再在空位插入 forced；需约定 **总数上限** 避免超 `maxMobsPerWave`。

---

## 5. 副本：Boss 前随机、关底 Boss 固定

- **流程**：`waves[]` 顺序执行；前面若干波 `kind = randomPool`；**最后一波（或独立节点）** `kind = boss` + 固定 `prefab` / `bossId`。
- **某波必带指定精英**：该 `WaveSpec` 增加 `forcedSpawns[]`（见上），与随机池 **叠加**；若与随机冲突（位置、数量），以配置优先级文档为准（建议：**forced 先生成占位，再随机补满 count**）。

---

## 6. Boss 与 `MobLayer` 同层（已确认）

**Boss 与小怪同一 `MobLayer`**：与现有 `FightStageController` 清场、追击、坐标系、卷轴补偿一致；Boss 与小怪共用同一套挂载与销毁逻辑，导演实例化时父节点仍为 `MobLayer`。

**表现**：可用子节点 **`Boss` 空节点分组**、或调整 **兄弟顺序 / `UITransform` 优先级**，让 Boss 立绘压住小怪。

**何时拆 `BossLayer`**：仅当需要 **独立相机、裁切、全屏演出与物理隔离** 时再拆；会分叉「挂点 + 清场」逻辑，首版不做。

---

## 6.1 备选：`BossLayer`（暂不采用）

| 方案 | 说明 |
|------|------|
| **独立 `BossLayer`** | 与小怪完全不同的层级控制时再引入；导演需支持多挂点。 |

---

## 7. 血条与表现（精英 / 勇士）

- **数据**：`tier` → `hpBarStyleId` 或 `{ borderSprite, skullIcon, glowMaterial }`。
- **实现落点**：扩展 **`FightMobHpBar`**（或子组件）：`setTier(tier)` 切换子节点显隐与资源；**不改怪物根预制体结构**也可，只要血条节点下预摆「边 / 骷髅」槽位。
- **数值**：`maxHp`、`atk` 在 `applyTier` 时写入（若尚无攻击组件，可先只接 HP）。

---

## 8. 配置存放（后续实现时）

- **荡妖**：小配置可挂在 **导演组件默认** 或 `resources/config/dangyao-encounter.json`。
- **副本**：独立 `EncounterConfig` 资源（JSON / Scriptable），关卡只换引用 ID。

---

## 9. 与现有代码的衔接清单（实现阶段用）

1. 从 `FightStageController.spawnMobWave` 抽出 **单只生成接口**：`spawnMob(prefab, localPos, spawnContext)`，`spawnContext` 含 `tier`、`mobId`、是否 forced 等。
2. 新增 **`FightEncounterDirector`**（名可再定）：订阅怪死亡 → 荡妖「清完再刷」；读 `WaveSpec` → 调舞台生成。
3. **`WaveSpec` TypeScript 接口**：`countMin/Max`、`pool[]`、`forcedSpawns[]`、`tierWeights`、`mode`（荡妖循环 / 副本线性）等。
4. **`FightMobRuntime`（或等价）**：`level` + `tier`（Normal/Elite/Champion）→ 按 **第 12 节** 公式算属性；`applyTier` / 血条与 `FightMobHpBar` 联动；死亡通知导演。
5. **`FightHeroStats`（或等价）**：主角 `level` 与基础属性；进荡妖或升级时从 **玩家模型** 同步；公式见 **第 12.2**。

---

## 10. 文档版本

- **状态**：已与客户确认方向，**尚未编码**；实现时以本页为准，变更请改本文件并留一句变更说明。

---

## 11. 当前「荡妖」场景需要怎么改（落地清单）

面向现有 `FightBattleStage` + `FightStageController` + `PageFight`，建议按顺序做：

1. **刷怪从舞台迁出**  
   - `FightStageController` 保留：`MobLayer`、生成坐标、`updateMobChase`、清场、`heroNode` 引用。  
   - **移除或弱化** 内联的「固定延迟刷两只」逻辑，改为 **对外接口**：`requestSpawn(spawnContext[])` 或回调，由 **导演** 调用。

2. **新增 `FightEncounterDirector`（或同名）**  
   - 挂在 `FightBattleStage` 根或子节点；`onLoad` 绑定舞台引用。  
   - **荡妖配置**：`mode = clearWave`（清完再下一波）、`WaveSpec`（数量区间 + 权重池 + `tierWeights`）。  
   - **监听**：怪死亡 → 本波 `alive--` → 为 0 时 `schedule` / 立即 `spawnNextWave()`。

3. **配置入口**  
   - 首版：`EncounterDirector` 上 **序列化默认 WaveSpec**（Inspector 可调）；或 `resources/config/dangyao-encounter.json` 由导演 `load`。  
   - `BottomNavBar` / 进荡妖：无需改，除非要传「关卡 id」；重置时调 **导演 `reset()` + 舞台 `resetToInitialState()`**。

4. **预制体**  
   - `FightBattleStage.prefab`：加导演组件；`MobLayer` 结构不变；Boss 仍挂 `MobLayer`。

5. **与等级、档位公式衔接**（见第 12 节）  
   - 导演在 `spawnContext` 里带 `level`、`tier`；舞台或 `FightMobRuntime` 在 `instantiate` 后 `applyStats()`。

---

## 12. 等级 + 强化档位：属性公式（小怪与人物）

### 12.1 小怪（先简化为乘法链）

**约定（首版）**：

```text
最终属性 = 基础属性 × 等级加成(等级) × 强化档位加成(档位)
```

- **基础属性**：预制体 / `FightMobChase`（或独立 `FightMobBaseStats`）上的 **lv1 或表 id 对应底表**。  
- **等级**：整数 `mobLevel`（波次、关卡表或全局难度注入）；**等级加成** `L(level)` 建议来自 **一张表**（如 `levelGrowth.json`：`{ "hp": 1.08, "atk": 1.05 }` 每级乘算，或直接 `1 + (level-1)*k`）。  
- **强化档位**：**仅三种**参与本公式 —— **`Normal`（普通） / `Elite`（精英） / `Champion`（勇士）`**；**档位加成** `T(tier)` 来自 **档位表**（`hpMul_atkMul`）。  
- **与第 4 节扩展档的关系**：`Overlord`、`Mythic` 等 **暂不乘进该式**；若以后启用，再改为「查表 key」或额外乘区，避免与「三档简单规则」混写。

**指定精英**：在应用完上式后，若配置另有 `forcedMul` 可再乘（可选）；默认 **只靠 tier + mobId 对应底表** 即可。

### 12.2 人物（主角）

- **同样增加 `level`（整数）**，建议公式与小怪 **同形**：  
  `最终 = 基础 × L(level) × …`  
  - 人物若没有「精英/勇士」档，**档位段恒为 `Normal`（乘 1）**，或省略 `T` 因子，仅 `基础 × L(level)`，与策划表一致即可。  
- **等级来源**：优先 **玩家/账号模型**（如 `PlayerModel.level`）；荡妖开始时把当前等级 **注入** 主角身上的 `FightHeroStats`（或同名组件），避免战斗里与 UI 数据源脱节。

### 12.3 实现落点建议

| 对象 | 建议组件 |
|------|----------|
| 小怪 | `FightMobRuntime`：`level`、`tier`、缓存 `maxHp`/`atk`；`applyFromBaseAndTables()`；死亡时通知导演。 |
| 主角 | `FightHeroStats`：`level`、基础攻防血；供后续技能、受击、飘字读取。 |
| 表 | `TierTable`、`LevelGrowthTable` 静态 JSON 或 `resources`，便于热调。 |

---

## 13. 人物是否从战斗舞台抽出独立预制体？

### 13.1 建议结论

| 阶段 | 建议 |
|------|------|
| **当前（荡妖 MVP）** | **不拆**：在 `FightBattleStage` 内 **Hero 子节点** 上挂 `FightHeroStats` + 原有 `Sprite`/`Hitbox` 即可；`FightStageController.heroNode` 继续指向该节点。改动小、与卷轴、追击坐标已对齐。 |
| **出现以下任一情况时再拆 `FightHero.prefab`** | 多场景复用同一套骨骼/皮肤；营地与战斗共用模型；Hero 子树过大、希望策划单独打开预制体；需要 **Addressable 热更主角包**。 |

### 13.2 拆出后的衔接

- `FightBattleStage` 内保留 **空锚点 `HeroSlot`**（或仍叫 `Hero`），运行时 **`instantiate(FightHero)` 挂到 Slot**；`FightStageController` 的 `heroNode` 改为 **运行时绑定**或 `@property` 指向 Slot，在 `startMarch` 前解析实际子节点。  
- **注意**：`Hitbox`、Widget、与 `MobLayer` 的相对坐标需与舞台一致；预制体根锚点与舞台子节点约定写进 Hero prefab 说明。

### 13.3 不拆时的注意点

- 等级、基础属性写在 **Hero 节点组件** 上，由 **全局玩家等级** 在进战或升级时 **同步刷新** 即可。

---

## 14. 变更记录

- **2026-05-08**：补充 Boss 与 `MobLayer` 同层（已确认）；增加荡妖改造清单、等级×档位公式、人物等级与是否拆 Hero 预制体的建议。

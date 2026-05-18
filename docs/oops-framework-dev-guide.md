# Oops Framework 通用开发指南

> 基于 [dgflash/oops-framework](https://gitee.com/dgflash/oops-framework) 教程工程（Creator **3.8.7**）与 [oops-plugin-framework](https://gitee.com/dgflash/oops-plugin-framework) **v2.1.0** 源码研读整理。  
> 官方 Wiki：<https://gitee.com/dgflash/oops-framework/wikis>

---

## 1. 三个仓库各是什么

| 仓库 | 用途 |
|------|------|
| **oops-plugin-framework** | Creator **扩展插件**，框架核心（`oops.*`、ECS、GUI、Res 等） |
| **oops-framework** | **教程/示例**项目，演示业务如何接入框架 |
| **oops-game-kit** | **新建游戏**模板（插件 + 初始化脚手架） |

从 3.5.2 起框架以**插件**形式分发，便于 `git pull` 升级而不污染业务仓库。

---

## 2. 接入步骤（新项目或 spike 分支）

### 2.1 安装插件

在项目根目录：

```bash
mkdir -p extensions && cd extensions
git clone -b master https://gitee.com/dgflash/oops-plugin-framework.git
cd oops-plugin-framework && npm install
```

或使用教程工程自带的 `update-oops-plugin-framework.sh`（Mac/Linux）/ `.bat`（Windows）。

### 2.2 场景与入口

1. 主场景挂 **`Main` 组件**，且 **`Main` 必须继承框架的 `Root`**（见 `assets/script/Main.ts`）。
2. 在编辑器为 `Root` 绑定两个节点：
   - **game**：三维/二维游戏世界父节点（可挂战斗摄像机）
   - **gui**：所有 UI 层的父节点
3. `resources/config.json`：**必选**，框架启动时加载；内含 `config`（dev/test/prod）、`gui` 层定义、`language`、`bundle`。

### 2.3 TypeScript 引用

教程工程使用：

- 相对路径：`../../extensions/oops-plugin-framework/assets/...`
- 或别名：`db://oops-framework/...`（插件 mount 后）

业务代码优先用 **`db://oops-framework/...`**，与插件解耦路径深度。

### 2.4 已有项目（如 xiyou）迁移建议

- 用 **Git tag + 分支**（如 `refactor/oops-core`）做 spike，不要复制整份框架到 `assets`。
- 目录建议：**`scripts/core/`** 薄封装 `oops.*`，**`scripts/game/`** 仅西游业务。
- 保留原 `Main.scene` 时：让现有 `Main` 脚本改为 `extends Root`，逐步把 `node.emit` 迁到 `oops.message` + `GameEvent` 枚举。

---

## 3. 启动生命周期（必须理解）

```
Root.onLoad
  → initModule()          // oops.res / message / timer / game / gui 实例化
  → iniStart()            // 子类可覆写，最早钩子
  → loadConfig()          // resources.load("config") → config.json
       → storage / audio / gui.initLayer(gui节点, config.gui)
       → enabled=true → init() → run()
```

子类 `Main` 典型覆写：

| 方法 | 时机 | 职责 |
|------|------|------|
| `initGui()` | `init()` 内最先（业务侧在 `Main` 里调用 `oops.gui.init(UIConfigData)`） | 注册 `UIID` → `UIConfig` 映射 |
| `initEcsSystem()` | 同上 | `oops.ecs.add(new XxxSystem())` |
| `run()` | 配置与 ECS 初始化完成后 | 创建根实体，如 `smc.initialize = ecs.getEntity(Initialize)` |

每帧：`Root.update` → `oops.ecs.execute(dt)`。

前后台：`Root` 已绑定 `GAME_SHOW` / `GAME_HIDE`，自动处理 timer、audio、director/game 暂停。

---

## 4. 全局入口 `oops` 模块

```typescript
import { oops } from "db://oops-framework/core/Oops";
```

| 成员 | 作用 |
|------|------|
| `oops.log` | 分级日志 |
| `oops.config` | `config.json` → `GameConfig` |
| `oops.storage` | 本地存储（可加密） |
| `oops.res` | 资源加载、bundle、目录、预加载 |
| `oops.message` | **全局**字符串事件总线 |
| `oops.timer` | 定时器（切后台会校正） |
| `oops.audio` | 音乐 / 音效 |
| `oops.gui` | 界面层、open/remove/toast/wait |
| `oops.game` | 游戏世界元素管理 |
| `oops.random` | 随机数 |
| `oops.language` | 多语言（可选） |
| `oops.ecs` | ECS 根系统 |
| `oops.mvvm` | VM 数据绑定（可选） |
| `oops.pool` | 特效对象池（可选） |

DEBUG 下 `window.oops` 可控制台调试。

---

## 5. 推荐业务目录（教程约定）

```
assets/script/
├── Main.ts                 # extends Root
└── game/
    ├── common/
    │   ├── config/
    │   │   ├── GameEvent.ts      # 全局事件名枚举
    │   │   ├── GameUIConfig.ts   # UIID + UIConfigData
    │   │   └── GameResPath.ts    # 资源路径常量（可选）
    │   ├── ecs/
    │   │   └── SingletonModuleComp.ts  # smc 单例入口
    │   └── table/                # JsonUtil 表访问类
    ├── initialize/           # 启动模块
    │   ├── Initialize.ts     # CCEntity
    │   ├── bll/InitRes.ts    # Comp + System
    │   └── view/LoadingViewComp.ts
    ├── account/              # 功能模块示例
    │   ├── Account.ts        # ecs.Entity
    │   ├── model/
    │   └── bll/
    └── role/                 # 标准三层
        ├── Role.ts           # CCEntity 聚合
        ├── model/            # 纯数据 Comp
        ├── bll/              # 业务 Comp + System（entityEnter）
        └── view/             # CCView / CCViewVM / GameComponent
```

### 5.1 模块分层含义

- **Entity（`CCEntity` / `ecs.Entity`）**：模块入口，组合 Comp，对外 API（如 `role.upgrade()`）。
- **model（Comp）**：状态、表驱动数据；可配合 **MVVM**（`vm` 字段）自动刷新 UI。
- **bll（Comp + System）**：一次性业务标记；`entityEnter` 处理完 **`e.remove(XXXComp)`** 回收。
- **view**：Prefab 上组件；通过 `entity.add(viewComp)` 与实体绑定。

### 5.2 单例模块 `smc`

```typescript
@ecs.register('SingletonModule')
export class SingletonModuleComp extends ecs.Comp {
    initialize: Initialize = null!;
    get account(): Account { return this.initialize.account; }
    reset() {}
}
export var smc = ecs.getSingleton(SingletonModuleComp);
```

跨模块访问：**`smc.account`**，避免场景里 `find` 与单例滥用。

---

## 6. ECS 使用规范

### 6.1 注册

```typescript
@ecs.register('Role')
export class Role extends CCEntity { ... }

@ecs.register('RoleUpgrade')
export class RoleUpgradeComp extends ecs.Comp {
    reset() { this.lv = 0; }
}

@ecs.register('Role')
export class RoleUpgradeSystem extends ecs.ComblockSystem implements ecs.IEntityEnterSystem {
    filter(): ecs.IMatcher {
        return ecs.allOf(RoleUpgradeComp, RoleModelLevelComp);
    }
    entityEnter(e: Role): void {
        // ... 业务
        e.remove(RoleUpgradeComp);
    }
}
```

要点：

- **System 与 Comp 同名空间**用第二个 `@ecs.register('Role')` 挂在 System 上，表示处理 `Role` 实体。
- **Comp 必须实现 `reset()`**，对象池复用时清空。
- 触发业务：`entity.add(RoleUpgradeComp)`，不要直接调 System。

### 6.2 视图挂到实体

```typescript
// 方式 A：Prefab 实例化后 add
const mv = node.getComponent(RoleViewComp)!;
this.add(mv);

// 方式 B：CCEntity.addPrefab / addUi
await this.addPrefab(RoleViewInfoComp, parent, "gui/prefab/role_info");
```

### 6.3 在 `Main.initEcsSystem` 注册

```typescript
protected initEcsSystem() {
    oops.ecs.add(new EcsPositionSystem());
}
// init() 末尾会 oops.ecs.init()
```

---

## 7. 全局事件 `oops.message`

### 7.1 定义

```typescript
export enum GameEvent {
    GameServerConnected = "GameServerConnected",
    LoginSuccess = "LoginSuccess",
}
```

### 7.2 订阅与释放

```typescript
oops.message.on(GameEvent.LoginSuccess, this.onHandler, this);
// onHandler(event: string, ...args: any)

protected onDestroy() {
    oops.message.off(GameEvent.LoginSuccess, this.onHandler, this);
}
```

- **`once`**：触发一次后自动移除。
- **`MessageEventData`**：批量注册，组件销毁时 `clear()`。
- **`GameComponent`**：自带 `this.on/off/dispatchEvent`（组件级，与全局 `oops.message` 不同）。

### 7.3 与 UI 协作

加载流程典型链：

`InitResSystem` 完成 → `oops.gui.open(UIID.Loading)` → `LoadingViewComp` 拉资源 → `smc.account.connect()` → `GameServerConnected` → 取玩家数据 → **`GameEvent.LoginSuccess`** → Loading 关闭 → 打开主界面。

---

## 8. UI 系统

### 8.1 配置

```typescript
export enum UIID {
    Loading = 1,
    Alert,
    Demo,
}

export var UIConfigData: { [key: number]: UIConfig } = {
    [UIID.Loading]: { layer: LayerType.UI, prefab: "loading/prefab/loading", bundle: "resources" },
    [UIID.Alert]: { layer: LayerType.Dialog, prefab: "common/prefab/alert", mask: true },
};
```

`config.json` 的 `gui` 数组定义**物理层**（LayerGame / LayerUI / LayerPopUp / LayerDialog / LayerNotify / LayerGuide）。

### 8.2 API

```typescript
oops.gui.init(UIConfigData);           // Main.initGui
const node = await oops.gui.open(UIID.Demo, { data: "参数" });
oops.gui.remove(UIID.Loading);
oops.gui.show(UIID.Demo);
oops.gui.removeCache(UIID.Loading);
oops.gui.toast("提示", true);          // true = 走多语言 key
oops.gui.waitOpen();
oops.gui.waitClose();
```

`UIConfig` 常用字段：`layer`、`prefab`、`bundle`、`mask`、`vacancy`（点空白关闭）、`destroy`。

### 8.3 界面脚本基类

| 基类 | 场景 |
|------|------|
| `GameComponent` | 普通 UI、按钮；自动释放加载的资源 |
| `CCViewVM<CCEntity>` | 加载界面 + MVVM `data` 绑定 |
| `CCView<CCEntity>` | 无 MVVM 的实体视图 |

打开界面后把视图 Comp 挂到实体：`role.add(node.getComponent(RoleViewInfoComp)!)`。

---

## 9. 资源加载 `oops.res`

- 默认包名：`oops.config.game.bundleDefault`（通常 `resources`）。
- 常用：`load` / `loadDir` / `loadAsync` / `preload`；支持指定 `bundle`。
- **`GameComponent`**：`this.loadPrefab` / `this.load` 等带引用计数，**onDestroy 自动释放**。
- 热更新、远程包：见插件 `ResLoader` 与教程 `HotUpdate`（可选，后期再接）。

公共资源初始化示例（`InitResSystem`）：

```typescript
oops.res.loadDir("common", next);
```

---

## 10. 配置表与 JSON

### 10.1 引擎配置 `resources/config.json`

环境字段：`version`、`frameRate`、`localDataKey/iv`、`mobileSafeArea`、`stats`、网络地址等。

### 10.2 游戏表 `JsonUtil`

```typescript
await JsonUtil.loadDir();  // 加载配置目录
const table = JsonUtil.get("RoleLevelUp");
```

表访问类（`TableXxx`）封装 id 与 getter，避免业务散落读 JSON。

### 10.3 Excel 插件（可选）

`extensions/oops-plugin-excel-to-json` + `excel/` 目录；导出到 `resources/config/game`。策划迭代期再启用。

---

## 11. 初始化与加载队列 `AsyncQueue`

`InitResSystem` 模式：

```typescript
const queue = new AsyncQueue();
queue.push((next) => { oops.language.setLanguage("zh", next); });
queue.push((next) => { oops.res.loadDir("common", next); });
queue.complete = async () => { await oops.gui.open(UIID.Loading); };
queue.play();
```

用于**串行**启动阶段，避免竞态。

---

## 12. 可选能力（按需引入）

| 能力 | 入口 | 说明 |
|------|------|------|
| MVVM | `oops.mvvm` / `CCViewVM` | 角色属性界面等 |
| 网络 | `libs/network` | NetNode、WebSocket |
| 热更 | `initialize/view/HotUpdate` | 原生包 |
| 行为树 / 动画状态机 | `libs/animator` | 战斗复杂时 |
| 多语言 | `oops.language` | config.json `language` 节点 |
| ECS 位置 | `MoveTo` + `EcsPositionSystem` | 演示用 |

**不要**在战斗逻辑未稳定前同时上热更 + Excel + 网络三层。

---

## 13. 新功能开发检查清单

1. **事件**：是否在 `GameEvent` 增加常量？监听是否在 `onDestroy` / `destroy()` 注销？
2. **UI**：是否增加 `UIID` + `UIConfigData`？Prefab 路径是否与 `resources` 一致？
3. **模块**：是否新建 `game/<feature>/` 的 Entity + model/bll/view？System 是否在 `Main.initEcsSystem` 注册？
4. **资源**：是否走 `oops.res` 或 `GameComponent` 加载以便自动释放？
5. **表数据**：是否 `TableXxx` + JsonUtil，而不是硬编码？
6. **跨模块**：是否通过 `smc` 或 `oops.message`，而不是 `find` + `getComponent` 链式查找？

---

## 14. 反模式（避免）

- 在 `Root.loadConfig` 完成前调用 `oops.gui.open`。
- 只用 `node.emit` 字符串且无常量表（与框架双轨）。
- Comp 不 `reset()`、System 不 `remove` 业务 Comp → 内存与重复触发。
- 每个技能一个独立 System 类（应优先 **数据驱动 + 少量 System**）。
- 把插件代码 copy 进 `assets/scripts`（升级困难）。
- 未读 `config.json` 的 `gui` 层就自定义层级节点。

---

## 15. 升级与版本

- 插件版本见 `Oops.ts` 的 `version` 与 `package.json` 的 `package_version`。
- 升级：`extensions/oops-plugin-framework` 内 `git pull` + `npm install`，再在 Creator 中验证编译。
- 教程工程 `package.json` 的 `creator.version` 应与你的 Creator **小版本接近**（如 3.8.7 ↔ 3.8.8 通常可试编译）。

---

## 16. 与「core / game」分层对照

| Oops 教程 | 建议落位 |
|-----------|----------|
| `extensions/oops-plugin-framework` | 不改动，仅升级 |
| `oops.*` 薄封装 | `assets/scripts/core/oops/` |
| `game/common/config` | `game/common/config` 或 `core` 若多项目共用 |
| `game/initialize`、`account`、`role` | `assets/scripts/game/` |
| 战斗、关卡、西游文案 | 仅 `game/`，不进入 `core` |

---

## 17. 参考文件（教程工程）

| 主题 | 路径 |
|------|------|
| 入口 | `assets/script/Main.ts` |
| 启动模块 | `game/initialize/Initialize.ts`、`bll/InitRes.ts` |
| 加载 UI | `game/initialize/view/LoadingViewComp.ts` |
| 账号流程 | `game/account/Account.ts`、`bll/AccountNetData.ts` |
| ECS 角色 | `game/role/Role.ts`、`bll/RoleUpgrade.ts` |
| UI 配置 | `game/common/config/GameUIConfig.ts` |
| 全局配置 | `assets/resources/config.json` |
| 框架 Root | `extensions/.../core/Root.ts` |
| 消息 | `extensions/.../common/event/MessageManager.ts` |
| GUI | `extensions/.../gui/layer/LayerManager.ts` |

---

## 修订记录

| 日期 | 说明 |
|------|------|
| 2026-05-18 | 初版：基于 oops-framework + oops-plugin-framework 2.1.0 研读 |

# rw-stagepass 小型剧场排期与票务后台

`rw-stagepass` 是面向独立剧场、Livehouse 和小型展演空间的最小闭环全栈 Web 应用，用来完成场地档期登记、演出排期、票种配置、售票记录、入场核销和结算归档。

## 目录结构

```text
rw-stagepass/
  frontend/              前端静态页面
    index.html
    styles.css
    app.js
  backend/               Node.js 后端服务
    server.js
    package.json
    data/store.json      本地 JSON 数据
  schema.sql             数据库建表脚本
  README.md
```

## 启动方式

进入后端目录启动服务：

```bash
cd rw-stagepass/backend
npm start
```

启动后访问：

```text
http://localhost:4182
```

如需修改端口：

```powershell
$env:PORT=4188; npm start
```

## 主要功能

- 场地概览：查看总排期、售票中场次、票房收入、待核销票数。
- 新增排期：登记演出名称、主办方、场地、演出时间、票种和票量。
- 档期冲突：同一场地的时间段重叠时拒绝保存。
- 售票记录：为指定场次选择票种并登记购票人、数量和渠道。
- 入场核销：按订单核销入场数量，自动更新票种已核销数量。
- 结算归档：按场次汇总票房、场租、服务费和应结金额。

## 数据说明

当前版本使用 `backend/data/store.json` 做本地持久化，适合演示和单机试用。`schema.sql` 提供场地、演出排期、票种、订单、核销和结算记录的表结构，后续可迁移到 MySQL、PostgreSQL 或 SQLite。

## 注意事项

- 当前后端未接入登录和权限控制，不建议直接暴露到公网。
- 本地 JSON 数据没有并发写入保护，适合单人试用或原型验证。
- 前端由后端同源托管，不需要单独启动前端服务。

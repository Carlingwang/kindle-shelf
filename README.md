# Kindle 书架

一个运行在 Mac 上的轻量局域网电子书中转站。电脑端上传 EPUB、MOBI 或 AZW3，程序会自动整理书名、作者、封面和其他元数据，生成 EPUB、兼容版 MOBI、KP2 版 AZW3 三种文件。Kindle Paperwhite 2 可以直接使用实验性浏览器访问书架并下载。

## 功能

- 简洁的电脑书架和专为老 Kindle 浏览器准备的无 JavaScript 下载页。
- 上传任意一种支持格式，自动生成 EPUB、MOBI、AZW3 三种版本。
- 优先读取书内元数据和封面，缺失时支持联网补全，也可以手动编辑后重新写入。
- 自动清理乱码、广告后缀和异常文件名，统一使用 `书名 - 作者.ext`。
- 每次转换后抽取全文并校验正文完整度，失败时保留上一个可用版本。
- Kindle 文件使用个人文档模式保留内嵌封面，并针对 KP2 生成 500 像素高的首页缩略图。
- 书籍、封面、日志和原文件备份全部保存在本机，不上传到云端。

## 当前稳定版本

`v0.1.0` 是经过 Kindle Paperwhite 2 实机验证的备份版本：AZW3/MOBI 可以正常阅读并显示完整尺寸封面。由于 Kindle 固件对非商店书籍的限制，当前 Kindle 文件会归入“个人文档”，而不是“书籍”。后续实验版本将研究在“书籍”分类下保留封面的兼容方案；在实机确认前不会替换此稳定版本。

## 环境要求

- macOS
- Node.js 22 或更高版本
- [Calibre](https://calibre-ebook.com/)（程序调用其转换和元数据工具）

## 使用方法

1. 双击 `启动Kindle书架.command`。
2. 在自动打开的 Mac 页面上传一本电子书；书名、作者、封面可以留空。
3. 把页面显示的“Kindle 访问地址”输入 Kindle 实验性浏览器。
4. 优先下载 AZW3；如果某一本书在老 Kindle 上排版异常，下载兼容版 MOBI。

Mac 和 Kindle 必须连接同一个 Wi-Fi。运行期间不要关闭启动程序的终端窗口。上传和编辑只允许从本机 `localhost` 操作，局域网设备只能浏览和下载。

首次运行会自动安装网页依赖并构建程序。电子书默认保存在项目的 `library` 文件夹，该目录已被 Git 忽略，不会随源码提交。

## 处理流程

- 优先读取书内已有的书名、作者、出版社、语言、ISBN、简介和封面。
- 缺失信息时，中文书先从豆瓣匹配，随后可由 Calibre 的 Google、Open Library 和 Google Images 元数据插件补全。
- 清理广告后缀、乱码和超长标题，使用 `书名 - 作者.ext` 命名。
- 以 EPUB 为统一母版，MOBI 使用通用的 MOBI 6，AZW3 使用 `kindle_pw` 输出配置；两种 Kindle 文件都会标记为个人文档，让设备使用书内封面。
- 把 Calibre 默认的 160×240 内嵌缩略图升级为最长边 500 像素，避免 KP2 首页按原尺寸显示时封面明显小于书架卡片。
- 使用 Calibre 的 metadata/polish 工具把信息和封面真正写入三个文件。
- 每种格式都会重新抽取全文并检查正文比例，也会重新抽取封面；任何一种校验失败时都不会替换书架文件。
- 重新生成前，现有文件会备份到 `library/.kindle-shelf/originals`。
- 转换日志保存在 `library/.kindle-shelf/logs`。

## 关于 Kindle 首页封面

Kindle 会把普通的旁加载 AZW3/MOBI 当成亚马逊商店书籍，并尝试根据 ASIN 下载首页缩略图；匹配失败时，固件会用默认封面替换文件内嵌封面。程序现在使用 Calibre 的 `--share-not-sync` 生成个人文档，不写入商店 ASIN/EBOK 标记，让 Kindle 直接采用书内封面；同时把文件内 Calibre 默认生成的 160×240 小缩略图替换为最长边 500 像素的版本，使 KP2 书架显示尺寸接近数据线导入的效果。这会让文件归入个人文档，并且没有 Whispersync；本程序本来就是本地下载，因此不影响正常阅读。

如果某个固件仍替换封面，USB 方式是最后的兜底：Calibre 会把对应缩略图额外写入 Kindle 的 `system/thumbnails`，并在重新连接设备时恢复被亚马逊删除的缩略图。

## 依赖与实现取舍

程序复用 Calibre 的 `ebook-convert`、`ebook-meta`、`ebook-polish` 和 `fetch-ebook-metadata`，并借鉴 Calibre-Web Automated 的自动转换、原文件备份和元数据写回思路。没有引入数据库、Docker 或后台任务队列，保持单机一键启动。

可通过环境变量 `KINDLE_LIBRARY_DIR` 把电子书目录改到其他位置。

## 开发与验证

```bash
npm test
npm run lint
npm run build
npm start
```

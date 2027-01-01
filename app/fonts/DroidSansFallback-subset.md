# Droid Sans Fallback 文档分享图子集

`DroidSansFallback-subset.ttf` 由 Ubuntu 的 `fonts-droid-fallback` 版本
`1:6.0.1r16-1.1build1` 中的 `DroidSansFallbackFull.ttf` 裁剪而成。
[Android 上游](https://android.googlesource.com/platform/frameworks/base/)。
原文件 SHA-256 为 `acb6440a713d880a13a21b468ba7cd43f5a2b2934972e51be791c880730777b8`。

Copyright © 2006, 2007, 2008, 2009, 2010 Google Corp.
Droid is a trademark of Google Corp.
Licensed under the [Apache License, Version 2.0](../../LICENSE).

子集保留 GB 2312 一级汉字、现有文档标题和路径用字、CJK 标点及全角符号。
已重建字符映射、字形索引和水平度量，移除竖排和排版表。

西文直接读取 Next.js 的 `next/og` 随附字体 Geist Regular（Copyright 2024 The Geist
Project Authors，SIL Open Font License 1.1），仓库没有另行复制该字体。

新增用字时，可在仓库根目录用 FontTools 从原字体重新裁剪。将新增字符放在
`extra.txt`，保留现有字符集，运行后再执行分享图测试。

```sh
pyftsubset /usr/share/fonts/truetype/droid/DroidSansFallbackFull.ttf \
  --unicodes="$(fc-query --format='%{charset}' app/fonts/DroidSansFallback-subset.ttf | tr ' ' ',')" \
  --text-file=extra.txt --output-file=app/fonts/DroidSansFallback-subset.ttf
```

---
title: Acme Widgets
tags: [widgets, "demo: one"]
---

<p align="center">
  <img src="https://example.com/logo.png" alt="Acme logo" width="120">
</p>

# Acme Widgets [![Build](https://img.shields.io/badge/build-passing-green.svg)](https://ci.example.com/acme)

Acme Widgets builds *small* widgets for **big** teams. See the [documentation](https://docs.example.com/guide_(v2)) or
visit https://example.com/start for a quick start.  
A hard line break sits before this line, and `inline code with | pipe` stays as it is.

Setext heading
==============

Another level two
-----------------

## Installation

1. Install the package:
   ```bash
   npm install acme-widgets --save
   ```
2. Import it in your code:

       const acme = require('acme-widgets');

3. Run the **first** widget.
   Continuation lines keep their indentation.

- [x] Done item with a [link][ref]
- [ ] Open item
  - Nested item one
  - Nested item two with `code`
    1. Deep ordered item
    2. Another deep item
* Star marker item
+ Plus marker item

## Options

| Option    | Type   | Default | Description                    |
|-----------|:------:|--------:|--------------------------------|
| `name`    | string | `"x"`   | The widget name, like `a\|b`   |
| `size`    | number | 10      | How big the widget is          |
| `verbose` | bool   |         | Print more ([details](#debug)) |

Name | Meaning
--- | ---
alpha | first
beta | second

> **Note**
> Quoted text continues here
> and ends here.
>
> > Nested quote with a list:
> > - item in quote
> > - second item in quote

### Debug

```js
// This comment must not be translated.
function hello() {
  return "https://example.com/not-translated";
}
```

~~~
tilde fence
~~~

![Screenshot of the dashboard](./images/dashboard.png "Dashboard title")

Footnote reference[^1] and an autolink <https://example.com/auto> and a mail <me@example.com>.

[^1]: The footnote text is translatable.

[ref]: https://example.com/ref "Reference title"

<!-- a comment
spanning lines -->

***

Last paragraph without a final newline.
Second line of it.
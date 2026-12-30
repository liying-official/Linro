---
name: Linro
colors:
  primary: "#87ceeb"
  on-primary: "#0d394a"
  surface: "#ffffff"
  on-surface: "#0d394a"
  background: "#f6fbfd"
  outline-variant: "#d8edf5"
  primary-container: "#eff8fc"
typography:
  headline-lg:
    fontFamily: Inter
    fontSize: 26px
    fontWeight: "600"
  display-md:
    fontFamily: Inter
    fontSize: 32px
    fontWeight: "600"
    lineHeight: 38.4px
  label-md:
    fontFamily: Inter
    fontSize: 13px
    fontWeight: "500"
rounded:
  sm: 8px
  lg: 16px
  xl: 20px
spacing:
  content-padding: 28px
  card-gap: 20px
  card-padding: 22px
components:
  metric:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface}"
    rounded: "{rounded.lg}"
    padding: "{spacing.card-padding}"
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.on-primary}"
    rounded: "{rounded.sm}"
  dialog:
    textColor: "{colors.on-surface}"
    rounded: "{rounded.xl}"
---

# Linro 管理界面 · Admin design

管理后台和静态演示共用样式。以现有天空蓝、白色和深色文字为基准，沿用系统字体回退、侧栏宽度、网格和移动端断点。表格、输入框和主内容保持实色，玻璃层限于固定顶栏和弹窗。高对比度或减少透明度时使用实色。

Admin and the static demo share the sky-blue palette, white surfaces, ink text, local font stack and responsive grid. Reserve frosted layers for the sticky header and dialogs. Keep tables and fields opaque. Provide solid surfaces for increased contrast and reduced transparency.

## 交互 · Interaction

| 控件 · Control | 规则 · Behavior |
| --- | --- |
| 分流规则 · Routing | 拖动手柄或用空格键、回车键选取，方向键移动，Esc 取消。仅调整本地列表顺序，保存后生效。Drag the handle or use Space or Enter, then the arrow keys. Escape cancels. Country rules still take priority over continents. |
| 到期时间 · Expiration | 可直接输入或打开日历。空值首次选日默认本地 23:59:59，点击“应用”才写回，取消保留原值。A blank field suggests 23:59:59 local time on the selected date. Apply preserves seconds. Escape returns to the form without saving. |
| 指标 · Metrics | 逐位过渡时始终保留可复制、可朗读的最终值。Preserve locale formatting, placeholders and the actual value for assistive technology. |
| 操作反馈 · Feedback | 图标微动、弹窗淡入和一次性边缘高光均不改变排版。Use brief icon and dialog transitions and one border sweep per interaction. Keep keyboard focus visible. |

跟随系统减少动效偏好。动画结束与否不影响表单提交、数值更新和键盘导航。所有脚本、样式和字体均沿用本地资源策略。

Honor reduced motion. Form submission, numeric updates and keyboard navigation work independently of animation completion. Serve all code and styles locally under the existing CSP.

## 窄屏与实时反馈 · Responsive behavior

- 页头优先为语言控件和退出操作留出空间。窄屏可简化面包屑，文字放大时操作可以换行。
  The header keeps language and sign-out controls reachable. Breadcrumbs may shorten, and actions can wrap on small screens.
- 统计配置提示使用独立位置。等待首次实时查询时，预览按钮不能提前启用。提示出现或状态文字改变时，地球工具栏的位置应保持稳定。
  Reserve space for the analytics notice and keep the globe controls stable. Wait for the live response before enabling preview.
- 时间文字在普通、悬停与选中状态都要可读。暂停列表更新时保留自动滚动偏好。地球临时停转不改变自转开关。
  Keep timestamps legible at rest, on hover and when selected. Preserve auto-scroll on pause and the auto-orbit preference during camera holds.

## 来源 · Sources

The editor uses [dnd kit](https://github.com/clauderic/dnd-kit) and [React DayPicker](https://github.com/gpbl/react-day-picker). See the [bundled notices](./licenses/UI-Notices.txt).

数字滚动、边框光效和玻璃层由 Linro 独立实现。The design references are [NumberFlow](https://github.com/barvian/number-flow), the [MIT Border Beam library](https://github.com/Jakubantalik/Libraries.dev/tree/main/packages/border-beam) and [Atmospheric Glass](https://github.com/google-labs-code/design.md/blob/main/examples/atmospheric-glass/DESIGN.md). Linro implements the dialog and control transitions in CSS. [Animate UI components](https://github.com/imskyleen/animate-ui/blob/main/LICENSE.md) and [Libraries.dev models](https://github.com/Jakubantalik/Libraries.dev/blob/main/LICENSE-MODEL.md) have separate restrictions and are excluded.

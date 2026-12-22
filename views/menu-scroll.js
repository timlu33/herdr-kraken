import { div } from "gpui-kit";
import { Scrollbar, v_flex } from "gpui-base";

// The built-in scrollbar caps its content as well as its viewport. Keep
// each menu row a direct scroll target for keyboard navigation.
export function menuScroll(id, scroll, maxHeight, rows) {
  return div().relative().min_h(0)
    .child(v_flex().id(id).max_h(maxHeight).overflow_y_scroll().track_scroll(scroll).children(rows))
    .child(Scrollbar.vertical(id).absolute().inset_0());
}

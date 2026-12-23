package com.applepi.mobile;

import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.StateListDrawable;
import android.text.InputFilter;
import android.text.InputType;
import android.view.Gravity;
import android.view.View;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

/** Native screens use the same ink, glyph and restrained hierarchy as the workspace. */
final class Page extends ScrollView {
  static final int PAPER = 0xffededed, MINT = 0xff86efc4, MUTED = 0xffb4b4b4, INK = 0xff0b0b0b;
  private final LinearLayout column;

  Page(MainActivity context, String title, String description) {
    super(context);
    setBackgroundColor(INK);
    setFillViewport(true);
    FrameLayout frame = new FrameLayout(context);
    addView(frame);
    column = new LinearLayout(context);
    column.setOrientation(LinearLayout.VERTICAL);
    column.setPadding(dp(26), dp(24), dp(26), dp(32));
    frame.addView(column, new FrameLayout.LayoutParams(-1, -2, Gravity.CENTER));
    frame.addOnLayoutChangeListener(
        (v, l, t, r, b, ol, ot, or, ob) -> {
          int width = Math.min(r - l, dp(528));
          var layout = column.getLayoutParams();
          if (layout.width != width) {
            layout.width = width;
            column.setLayoutParams(layout);
          }
        });
    LinearLayout brand = new LinearLayout(context);
    brand.setGravity(Gravity.CENTER_VERTICAL);
    ImageView glyph = new ImageView(context);
    glyph.setImageResource(R.drawable.glyph);
    glyph.setScaleX(1.75f);
    glyph.setScaleY(1.75f);
    brand.addView(glyph, dp(28), dp(28));
    TextView mark = label("Apple Pi", 18, PAPER);
    mark.setPadding(dp(9), 0, 0, 0);
    brand.addView(mark);
    add(brand, 0);
    TextView heading = label(title, 30, PAPER);
    heading.setTypeface(Typeface.create("sans-serif-medium", Typeface.NORMAL));
    heading.setAccessibilityHeading(true);
    add(heading, 32);
    if (!description.isEmpty()) note(description);
  }

  int dp(int value) {
    return Math.round(value * getResources().getDisplayMetrics().density);
  }

  void add(View item, int gap) {
    LinearLayout.LayoutParams layout = new LinearLayout.LayoutParams(-1, -2);
    layout.topMargin = dp(gap);
    column.addView(item, layout);
  }

  private TextView label(String text, int size, int color) {
    TextView label = new TextView(getContext());
    label.setText(text);
    label.setTextSize(size);
    label.setTextColor(color);
    label.setLineSpacing(0, 1.12f);
    return label;
  }

  TextView note(String text) {
    TextView label = label(text, 16, MUTED);
    add(label, 12);
    return label;
  }

  void address(String origin) {
    TextView label = label(origin, 17, PAPER);
    label.setTypeface(Typeface.MONOSPACE);
    add(label, 20);
  }

  void match(String code) {
    TextView match = label(code.substring(0, 3) + " " + code.substring(3), 38, MINT);
    match.setLetterSpacing(.08f);
    match.setTypeface(Typeface.MONOSPACE);
    match.setGravity(Gravity.CENTER);
    match.setBackground(rect(0xff13251e));
    match.setPadding(0, dp(18), 0, dp(18));
    add(match, 24);
  }

  EditText field(String hint, String value, boolean secret) {
    EditText input = new EditText(getContext());
    input.setSingleLine(true);
    input.setSaveEnabled(false);
    input.setImportantForAutofill(IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS);
    input.setInputType(
        InputType.TYPE_CLASS_TEXT
            | (secret
                ? InputType.TYPE_TEXT_VARIATION_PASSWORD
                : InputType.TYPE_TEXT_FLAG_CAP_WORDS));
    input.setFilters(new InputFilter[] {new InputFilter.LengthFilter(secret ? 2048 : 100)});
    input.setHint(hint);
    input.setText(value);
    input.setMinHeight(dp(52));
    input.setImeOptions(android.view.inputmethod.EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING);
    add(input, 16);
    return input;
  }

  private GradientDrawable rect(int color) {
    GradientDrawable bg = new GradientDrawable();
    bg.setColor(color);
    bg.setCornerRadius(dp(14));
    return bg;
  }

  void action(String text, boolean primary, Runnable run) {
    Button button = new Button(getContext());
    button.setAllCaps(false);
    button.setTextSize(16);
    button.setText(text);
    button.setPadding(dp(16), dp(12), dp(16), dp(12));
    button.setMinHeight(dp(54));
    button.setTextColor(primary ? INK : PAPER);
    button.setOnClickListener(v -> run.run());
    StateListDrawable states = new StateListDrawable();
    for (int state : new int[] {android.R.attr.state_pressed, android.R.attr.state_focused})
      states.addState(new int[] {state}, rect(primary ? 0xff5cc89c : 0xff454545));
    states.addState(new int[0], rect(primary ? MINT : 0xff242424));
    button.setBackground(states);
    add(button, primary ? 26 : 10);
  }
}

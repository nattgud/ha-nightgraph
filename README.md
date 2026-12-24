# NightGraph

Fast, good-looking charts for Home Assistant dashboards. NightGraph draws everything itself on a `<canvas>` with zero dependencies, so it loads quickly and handles many data points without slowing down.

![NightGraph cards](docs/screenshot.jpg)

## Features

- **8 chart types:** line, area, bar, sparkline, gauge, pie, donut and heatmap.
- **Two data sources:** recorder **history** (every state change) or **long-term statistics** (5-minute/hourly/daily/weekly/monthly aggregates that are kept forever, which is ideal for energy).
- **Graphical editor:** pick the chart type from tiles, add entities, and set colors, axes, thresholds and display options. No YAML needed.
- **Mixed charts:** draw each entity as a line, area or bar on the same chart, with a second Y axis on the right.
- **Comparison:** draw yesterday, last week, last year or any other date on top of the period shown.
- **Bar grouping:** group into 5 min, 15 min, hour, day, week, month or year buckets, using mean (time weighted), min, max, median, first, last, sum, count or delta (for counters/meters). Bars can be stacked.
- **Thresholds:** dashed lines with labels, shaded bands, threshold-colored lines/bars/gauges/heatmaps.
- **Interactive:** hover/tap tooltips that only list entities with a value at that time (with many entities they fit in columns; on touch screens a tapped tooltip stays until you tap somewhere else), zoom by dragging, scroll wheel or pinch, all the way down to seconds (double-click or double-tap to reset), click the legend to hide series, click a value to open the entity's details.
- **Localized like Home Assistant:** follows your profile's language, time format (12/24 h), number format, first day of the week and time zone (your browser's or the server's).
- **Live:** new states appear instantly without re-fetching.
- **Extras:** min/max markers, average lines, min/avg/max in the legend, smooth/linear/step curves, dash patterns, neon glow, attributes of any type as series (numbers, text with numbers, lists, objects, JSON strings), multiply/offset/invert transforms, calendar periods (today, this week, last month…).
- Follows your Home Assistant theme (light and dark).

## Installation

### Marketplace (recommended)

1. In Home Assistant, go to **Settings → Marketplace**.
2. Select **Add from link** and enter `https://github.com/nattgud/ha-nightgraph`. If asked for the type, choose **Dashboard**.
3. Open **NightGraph** and select **Download**.
4. Reload the browser.

The Marketplace adds the dashboard resource for you.

### Manual

1. Download `ha-nightgraph.js` from the [latest release](https://github.com/nattgud/ha-nightgraph/releases/latest).
2. Copy it to `<config>/www/ha-nightgraph.js`.
3. Under **Settings → Dashboards → ⋮ → Resources**, add `/local/ha-nightgraph.js` as a **JavaScript module**.

## Usage

Edit a dashboard, select **Add card**, and search for **NightGraph**. Everything can be set in the visual editor:

![Editor](docs/editor.jpg)

### YAML examples

```yaml
# Temperature, last 48 h, humidity on a right-hand axis
type: custom:nightgraph-card
title: Climate
chart_type: line
hours_to_show: 48
entities:
  - sensor.living_room_temperature
  - entity: sensor.outdoor_temperature
    type: area
  - entity: sensor.living_room_humidity
    axis: right
    dash: 4 4
show:
  min_max: true
```

```yaml
# Daily energy this month, stacked, from long-term statistics
type: custom:nightgraph-card
title: Energy per day
chart_type: bar
source: statistics
span: this_month
period: day
stacked: true
entities:
  - sensor.heat_pump_energy
  - sensor.ev_charger_energy
  - sensor.household_energy
```

```yaml
# CO₂ gauge with colored segments
type: custom:nightgraph-card
chart_type: gauge
gauge: { min: 400, max: 1600, needle: true }
thresholds:
  - { value: 0, color: '#06d6a0' }
  - { value: 800, color: '#ffb703' }
  - { value: 1000, color: '#ef476f' }
entities:
  - sensor.office_co2
```

```yaml
# Two days of power with a brush below, starting on the last 6 hours
type: custom:nightgraph-card
chart_type: area
hours_to_show: 48
brush:
  height: 60
  selection_span: 6h
entities:
  - sensor.house_power
```

```yaml
# Battery: red at or below 20 %, yellow at or below 50 %
type: custom:nightgraph-card
chart_type: line
color_by_threshold: true
thresholds:
  - { value: 50, color: "#ffb703", direction: below }
  - { value: 20, color: "#ef476f", direction: below, label: Low }
entities:
  - sensor.phone_battery
```

```yaml
# Two weeks of outdoor temperature by hour of day
type: custom:nightgraph-card
title: Outdoor temperature
chart_type: heatmap
source: statistics
hours_to_show: 336
heatmap: { scheme: thermal }
entities:
  - sensor.outdoor_temperature
```

## Configuration reference

### Card

| Option | Default | Description |
| --- | --- | --- |
| `chart_type` | `line` | `line`, `area`, `bar`, `sparkline`, `gauge`, `pie`, `donut`, `heatmap` |
| `title` | | Card title |
| `entities` | | List of entity ids, or objects (see below) |
| `span` | `rolling` | `rolling`, `today`, `yesterday`, `this_week`, `last_week`, `this_month`, `last_month`, `this_year`. Calendar periods start exactly at their start: `today` draws no values from yesterday |
| `hours_to_show` | `24` | Window length when `span: rolling`: hours (`24`, `0.5`) or a duration (`10min`, `2h`, `3d`, `1w`). `0` together with `show_future` shows only what lies ahead, nothing from before now |
| `start`, `end` | | Your own time span, e.g. `start: today - 7d` with `end: today`. Goes before `span` and `hours_to_show`. See [Time spans](#time-spans) |
| `show_future` | off | Reach past now to show future values, like forecasts and price lists. `auto` reaches as far as values exist. A duration such as `12h` or `2d` (or a number of hours) is a fixed time ahead. Works with every `span`. Sensors themselves still stop at now |
| `compare` | off | Draw an earlier period on top of the one shown: `1d`, `7d`, `2w`, `1mo`, `1y`, `previous`, a date (`2026-12-01`), an average (`avg last_month`, `avg 8w`), or a list of them. Can be set per entity. See [Comparing periods](#comparing-periods) |
| `now_line` | `true` | Draw a dashed "now" line when `show_future` is on |
| `source` | `history` | `history` or `statistics` |
| `period` | `auto` | Bucket size for bars and statistics: `5minute`, `15minute`, `hour`, `day`, `week`, `month`, `year` |
| `stat_type` | `auto` | `mean`, `min`, `max`, `change`, `sum`, `state`. `auto` uses `change` for meters and `mean` for everything else |
| `aggregate` | `auto` | How history is grouped into bars or heatmap cells: `mean`, `min`, `max`, `median`, `first`, `last`, `sum`, `delta`, `count`. `auto` uses `delta` for counters and `mean` for everything else, also for lists drawn as a series |
| `stacked` | `false` | Stack bars |
| `height` | `200` | Chart height in px |
| `refresh_interval` | auto | Seconds between full reloads (live states are added in between) |
| `curve` | `smooth` | `smooth`, `linear`, `step` |
| `line_width` | `2` | |
| `fill_opacity` | | Area fill opacity (0–1) |
| `bar_width` / `bar_radius` | `0.78` / auto | Bar width as a fraction of its slot, and corner radius |
| `decimals` | auto | Decimals for all values |
| `thresholds` | | List of `{value, color, label, direction}`. `direction`: `above` (default, color applies at or above the value) or `below` (at or below) |
| `color_by_threshold` | `false` | Color lines, bars and heatmaps by threshold |
| `threshold_strength` | `100` | How strongly threshold colors apply, in percent (0 = entity color, 100 = full threshold color). Can be set per entity. |
| `threshold_style` | `color` | How threshold colors show on lines, areas and bars: `color` recolors the line, `outline` keeps the entity color and draws a thin outline in the threshold color where the value is within a threshold. Can be set per entity |
| `threshold_outline_width` | `1.5` | Outline width in px for `threshold_style: outline`. Can be set per entity |
| `fit_thresholds` | `false` | Always include thresholds in the Y range |
| `zoom` | `true` | Zoom by dragging with the mouse, the scroll wheel or pinching on touch screens. Drag with one finger to pan a zoomed chart, horizontal scroll pans too. Double-click or double-tap resets |
| `tooltip_match` | `time` | Which values the tooltip shows on line/area charts: `time` snaps to the data point nearest the pointer and lists only the entities that have a point at that same time (step lines and bars always show their value); `nearest` lists every entity's nearest point, wherever it is |
| `zoom_wheel` | `always` | Scroll wheel zoom: `always`, `ctrl` (only with Ctrl/⌘ held) or `off`. When the chart is fully zoomed out, scrolling down scrolls the page |
| `brush` | off | Small overview chart below the main chart (line/area/bar), like a "brush". Off unless you turn it on: `brush: true` or `brush: { height: 60, selection_span: 6h }`. Drag the window or its edges, drag or click elsewhere to pick a new one. `selection_span` is the window shown at start (`30min`, `6h`, `2d`, `1w`, or hours as a number); empty shows everything. `selection_start` is where that window sits: `end` (default, the latest part), `start`, `now` (from now and ahead, handy with future values), `until_now` (up to now) or `center` (now in the middle) |
| `animate` | `true` | Entry animations |
| `transparent` | `false` | No card background |
| `click_opens_more_info` | `true` | |
| `font_size` | | Text sizes: `{title, value, unit, name, legend, axis}`. A number is pixels (`14`); `1.2em`, `90%`, `14px` also work. `value` and `unit` are the current values in the header, `name` the names under them, `axis` the axis labels |
| `x_axis` | | `{density, interval}`. `density`: `fewer`, `more` or `most` time labels (`more` and `most` also allow steps of seconds and 2 minutes on short spans). `interval`: a fixed step between labels, e.g. `10min`, `1h`, `1d`; labels that would overlap are skipped |
| `y_axis` / `y_axis_right` | | `{min, max, unit, decimals, label}` |
| `axes_by_unit` | `false` | One Y axis per unit. The first unit gets the left axis, the second the right one, and every further unit its own axis. Entities with an `axis` of their own keep it |
| `y_axes` | | Settings for extra axes, keyed by axis name: `{side, label, min, max, unit, decimals}`. `side` is `left` or `right` (default: the side with fewer axes) |
| `gauge` | | `{min, max, needle, thickness, show_min_max, show_name, show_segments}` |
| `heatmap` | | `{scheme: mono/thermal/viridis/night/ocean/fire, color_min, color_mid, color_max, colors: [...], min, max}` |
| `donut_width` / `donut_label` | | Ring width (0–1) and center text |
| `show` | | See below |

`show.min_max` is `true` (min and max), `false`, `min` or `max`; each entity can override it with `min_max`.

`show` options: `header`, `states`, `legend`, `legend_position` (`bottom`/`top`/`header`/`none`; `header` makes the current values the legend, so there's just one row: click a name to hide its series, click a value to open the entity. Entities with `hide_state` are listed there by name only. `none` hides the legend), `legend_values`, `tooltip`, `grid`, `x_axis`, `y_axis`, `points`, `min_max`, `average`, `thresholds`, `threshold_bands`, `glow`, `pie_labels`.

### Entity

| Option | Description |
| --- | --- |
| `entity` | Entity id, or an external statistic id such as `tibber:energy_consumption` |
| `name`, `color`, `unit`, `decimals` | Display overrides. `color` accepts any CSS color or `var(--x)` |
| `type` | `line`, `area` or `bar`, to mix types in one chart |
| `axis` | `left`, `right`, or any name for an extra axis, e.g. `power`. Entities with the same name share that axis. See [Several Y axes](#several-y-axes) |
| `attribute` | Chart an attribute instead of the state, e.g. `current_temperature` on a climate entity. Paths into lists and objects work too, see [Attributes](#attributes). Attributes are always read from the history, also when the chart uses statistics |
| `attribute_list` | How a list or object attribute becomes a value: `mean` (default), `min`, `max`, `sum`, `median`, `first`, `last`, `count`, `series`, or `custom` (you choose each row's time and value, see [Custom rows](#custom-rows)). With `series`, the whole list is drawn as a time series. Each item needs a time and a value, for example a price list or a weather forecast. Use `show_future` to see the points after now |
| `attribute_value_key` | Which key in each list item to use as the value, e.g. `temperature`. Detected automatically when left out (`value`, `price`, `temperature`, `state`… or the first numeric key) |
| `row_time` / `row_value` | With `attribute_list: custom`: what each row's time and value are. Use a key, or an expression built from keys. See [Custom rows](#custom-rows) |
| `row_match` / `row_match_key` | With `attribute_list: custom`: a pattern that picks parts out of each row, e.g. `t{h}` on attribute names like `t13.75`. See [Attribute names as keys](#attribute-names-as-keys) |
| `data_generator` | JavaScript that returns the points itself. See [JavaScript data](#javascript-data) |
| `attribute_interval` | Time between rows when the rows have no time of their own. The first row is the current hour (or interval), the next one is one interval later, and so on. Default `1h`; e.g. `15min`, `1d` |
| `attribute_time_key` | Which key in each list item holds the time in `series` mode, e.g. `datetime`. Detected automatically when left out (`datetime`, `start`, `time`, `timestamp`…) |
| `stat_type`, `aggregate`, `source` | Override the card setting for this entity |
| `multiply`, `offset`, `invert` | Transform values |
| `compare` | Comparison for this entity (overrides the card value). `false` turns it off |
| `curve`, `line_width`, `fill_opacity`, `dash`, `show_points` | Line styling |
| `min_max` | Min / max markers for this entity: `both`, `min`, `max` or `none` (overrides `show.min_max`) |
| `threshold_strength` | Threshold color strength for this entity, 0–100 % (overrides the card value) |
| `threshold_style`, `threshold_outline_width` | Threshold style for this entity (`color` or `outline`) and outline width (override the card values) |
| `min`, `max` | Gauge range for this entity |
| `hidden`, `hide_state` | Hide the series, or only its value in the header |
| `hide_in_graph` | Show the value in the header only: the series isn't drawn, and it's left out of the legend, the axes and the brush |
| `hide_in_legend` | Leave this entity out of the legend (it's still drawn) |
| `hide_in_brush` | Leave this entity out of the brush overview (in the editor: *Appearance* → *Entities in the brush*) |

### Time spans

`span` and `hours_to_show` cover the common cases. With `start` and `end` you pick both edges yourself, and either can lie on a whole period:

```yaml
type: custom:nightgraph-card
chart_type: bar
start: today - 7d    # today and the 7 whole days before it: 8 bars
end: today
period: day
entities:
  - sensor.energy_heating
```

| To see | `start` | `end` |
| --- | --- | --- |
| Today and the 7 days before | `today - 7d` | `today` |
| 7 days, today included | `today - 6d` | `today` |
| The last 7 finished days | `today - 7d` | `yesterday` |
| This week and the 3 before | `this_week - 3w` | `this_week` |
| 12 months, this one included | `this_month - 11mo` | `this_month` |
| From midnight yesterday until now | `yesterday` | `now` |
| Today between 06:00 and 22:00 | `today 06:00` | `today 22:00` |
| From a fixed date | `2026-12-01` | `today` |

- **Words:** `today`, `yesterday`, `tomorrow`, `now`, a date, and `this_`, `last_` or `next_` with `hour`, `week`, `month` or `year`. Days can have a time of day.
- **Whole periods:** `start` is the beginning of the period and `end` is its end, so `end: today` is midnight tonight. They follow the calendar, time zone and first day of the week in Home Assistant.
- **Add or take away:** `min`, `h`, `d`, `w`, `mo`, `y`, e.g. `now - 36h`.
- **`end` can be left out:** it is then the end of today, or now when `start` counts from `now`. `end` needs a `start`.
- A span that can't be read is ignored, with a warning in the browser console.

**Bars per day** in a rolling window (`hours_to_show: 7d`) start in the middle of a day, so the first bar is incomplete and today's bar may lie outside the chart just after midnight. Use `start: today - 7d` instead. In the editor, choose *Period* → *Whole periods*.

### Comparing periods

`compare` draws the same sensors from an earlier period on the same time axis, so yesterday's 14:00 is at today's 14:00. The comparison is paler and dashed, has its own name in the legend and tooltip ("Outdoor (yesterday)"), and covers the whole period, also the hours that haven't happened yet.

```yaml
type: custom:nightgraph-card
span: today
compare: 1d          # or a list: [1d, 7d]
entities:
  - sensor.outdoor_temperature
  - entity: sensor.humidity
    compare: false   # not this one
```

- `1d`, `7d`, `2w`, `1mo`, `1y`: that far back. Durations like `12h` work too.
- `previous`: the period before the one shown, e.g. last week with `span: this_week`. With `start` and `end` it goes back as many whole periods as the chart covers.
- `2026-12-01`: that day, or the week, month or year it belongs to when the chart shows one.
- `avg last_month` (or `last_week`, `last_year`): the average of that calendar period, see below.
- `avg 30d`, `avg 8w`, `avg 6mo`, `avg 1y`: the average of that long before the period shown.

**Averages** show what is usual at each time. The longer time is cut into pieces as long as the period shown, and those are averaged:

| Chart shows | The average with `avg last_month` |
| --- | --- |
| `span: today` | Per hour over all days: 14:00 today against a usual 14:00 |
| `span: this_week` | Per weekday and hour over all weeks: Tuesday 14:00 against a usual Tuesday 14:00 |
| Daily bars with `span: this_week` | Per weekday: Tuesday's bar against a usual Tuesday |

Averages always come from the long-term statistics, also when the chart shows history, so the sensor needs a `state_class`. They follow the chart's resolution, but are never finer than one hour. Meters drawn as bars are compared by usage, not by reading. Rolling windows work the same way: up to 24 hours are averaged per hour of the day, up to 7 days per weekday and hour (up to 14 days with `start` and `end`).

It works for line, area, bar and sparkline charts. Bars are drawn next to each other, and stacked bars get one stack per period. Home Assistant keeps about 10 days of history by default. Further back, the hourly long-term statistics are used, for sensors that have them.

**Lists and `data_generator`** only hold their current content, so the comparison uses what the sensor itself was at the time. That works when the sensor's own value is the list's value right now, like a Nord Pool sensor that shows the current price and has today's prices in `raw_today`. `multiply`, `offset` and `invert` apply to the comparison too. With `raw_today` and `raw_tomorrow` as two entities, the comparison follows the first and covers both days. A list that holds something else than the sensor's value has nothing to be compared with.

### Attributes

Every attribute type can be charted:

- **Numbers** are used as they are. `true`/`false` and `on`/`off` become 1 and 0.
- **Text** that holds a number, such as `"21,5 °C"` or `"12.5 m/s"`, is read as that number.
- **Lists** of numbers or objects are reduced to one value with `attribute_list` (mean by default). They can also be drawn as a time series with `attribute_list: series`.
- **Objects** are reduced in the same way, using their numeric values. A `{time: value}` map can also be drawn as a series.
- **JSON strings** holding a list or object are parsed first.

`attribute` takes a path to reach into nested data. A key that matches the whole path exactly always wins, so old configs read the same as before.

**One value from every row.** Write `[*]` where the row number would go, e.g. `data[*].sun`. `[]` and any word that isn't a number also work, such as `data[index].sun`. When the rows carry a time, every row becomes a point in the chart. The time key is found on its own: a known name such as `datetime`, `start` or `ts`, or any key holding a date. Rows without a time are laid out forward from now: the first row is the current hour, the next is one hour later (set `attribute_interval` for another step). To reduce the rows to one value instead, set `attribute_list`, e.g. `max`.

In the visual editor you don't need to type a path. The attribute list also offers "data → sun on each row" for every numeric key in a list. The row value and time key are dropdowns with an example value next to each key.

```yaml
type: custom:nightgraph-card
hours_to_show: 12
show_future: auto                # or e.g. 24h
entities:
  - entity: sensor.solar_forecast
    attribute: data[*].sun         # "sun" on every row, placed at each row's time
  - entity: weather.home
    attribute: forecast            # a list of {datetime, temperature, …}
    attribute_list: series
    attribute_value_key: temperature
  - entity: weather.home
    attribute: forecast[0].temperature   # first item; [-1] is the last item
  - entity: sensor.nordpool
    attribute: raw_today           # a price list of {start, value}
    attribute_list: series
  - entity: sensor.nordpool
    attribute: today
    attribute_list: max            # highest price in the list
```

### Custom rows

When a list's rows don't fit the automatic reading, set `attribute_list: custom`. You then choose each row's time and value yourself:

- **`row_value`** is a key from the row, or math with keys, e.g. `sun / 1000` or `(price + fee) * 1.25`. A key that isn't a plain name is written as `row['cloud cover']`.
- **`row_time`** is a key that holds a date or timestamp, or a time built from keys, e.g. `date + 'T' + hour + ':00'`. These are also available:

  | Name | Meaning |
  |---|---|
  | `i` | The row number (0, 1, 2…) |
  | `today` | Midnight today |
  | `start` | Start of the current hour (or `attribute_interval`) |
  | `now` | The time now |
  | `MIN`, `HOUR`, `DAY` | Durations in ms, e.g. `today + hour * HOUR` |

Leave a field empty to keep the automatic choice. A `{key: value}` object is read as rows with `key` and `value`.

The visual editor has buttons for every key in the rows. A preview below the fields shows the first points, so you can see right away whether the times and values come out right.

```yaml
- entity: sensor.solar_forecast
  attribute: hourly
  attribute_list: custom
  row_time: "date + 'T' + hour + ':00'"
  row_value: "sun * (1 - row['cloud cover'] / 100)"
```

The expressions are JavaScript and run in your browser, like the rest of the card.

### Attribute names as keys

Some sensors keep one attribute per time slot, with the time in the name: `t13.45`, `13:45`, `price_13_45`, `2026-12-09T13:45`… Set `attribute: "*"` to read every attribute of the entity as a row with `key` (the attribute's name) and `value`. Then add `row_match`, a pattern that describes the names. Write `{part:format}` where a part is; everything else must match exactly. Names that don't match, such as `currency`, are left out.

**Part** says what the number means:

| Part | Meaning |
|---|---|
| `h`, `m`, `s` | Hour, minute, second. Decimals carry over: `h` = 13.75 is 13:45 |
| `y`, `mo`, `d` | Year, month, day. Parts left out are today's |
| `date` | A whole date, e.g. `2026-12-09` |
| `ampm` | `am` / `pm`, for a 12-hour clock |
| `unix` | Unix time, in seconds or ms |
| any other name | Not a time. Use it in `row_time` or `row_value`, e.g. `{q:int}` |

**Format** says how it is written:

| Format | Matches |
|---|---|
| `int` | A whole number, any length: `7`, `13` |
| `dec` | A number with decimals: `13.75`, `13,75`, `14` |
| `2` (any count) | Exactly that many digits: `07`, `13` |
| `1-2` | Between one and two digits |
| `text` | Any text |

Leave out the format and the part decides: `{h}`, `{m}` and `{s}` take any number, `{date}` and other names any text.

| Attribute names | Pattern |
|---|---|
| `t13.75` (decimal hours) | `t{h:dec}` |
| `t13.45` (hour.minute) | `t{h:int}.{m:2}` |
| `13:45` | `{h:2}:{m:2}` |
| `t1345` | `t{h:2}{m:2}` |
| `price_13_5` (no leading zero) | `price_{h:int}_{m:int}` |
| `2026-12-09 13:45` | `{y:4}-{mo:2}-{d:2} {h:2}:{m:2}`, or `{date} {h:int}:{m:2}` |
| `9/12 18` | `{d:1-2}/{mo:1-2} {h:int}` |
| `1:45 PM` | `{h:int}:{m:2} {ampm}` |
| `ts_1796745600` | `ts_{unix}` |
| `slot_55` (quarter number) | `slot_{q:int}`, with `row_time: today + q * 15 * MIN` |

**Minutes or decimal hours?** One name such as `t13.45` could mean either, so the pattern says which: `t{h:int}.{m:2}` reads 13:45, `t{h:dec}` reads 13.45 hours. The visual editor looks at all of the names and suggests a pattern that fits them; click it to use it. It also warns when a part can't be right, e.g. a "minute" of 75, and lists the names that don't match.

All parts can be used in `row_time` and `row_value`, and `row_time` wins over the parts. A regular expression with groups also works, e.g. `^t(?<h>[\d.]+)$`; numbered groups are `g1`, `g2`… `row_match_key` matches the pattern against another key of each row instead of the name. The older names `{HH}`, `{mm}`, `{ss}`, `{yyyy}`, `{MM}` and `{dd}` (fixed digits) still work.

```yaml
- entity: sensor.price_slots
  attribute: "*"
  attribute_list: custom
  row_match: "t{h:dec}"          # names like t13.75
```

In the visual editor, pick **All attributes** under *Data source* and type the pattern. The preview shows the points it gives.

### JavaScript data

For full control, pick **JavaScript** under *Data source* (or set `data_generator`). The code returns the points; it runs in your browser every time the card draws. These names are available:

| Name | Meaning |
|---|---|
| `entity` | The entity's state object |
| `attributes` | Its attributes |
| `hass` | The whole Home Assistant object |
| `now`, `today`, `start` | Now, midnight today, start of this hour (ms) |
| `MIN`, `HOUR`, `DAY` | Durations in ms |

Return a list of `[time, value]`, `{time, value}` or `{x, y}`, or an object `{time: value}`. A time can be ms, seconds or a date text. Code without `return` is read as one expression.

```yaml
- entity: sensor.price_slots
  type: bar
  data_generator: |
    return Object.entries(attributes)
      .filter(([key]) => /^t[\d.]+$/.test(key))
      .map(([key, value]) => [today + parseFloat(key.slice(1)) * HOUR, value]);
```

### Several Y axes

Each entity can have an axis of its own, so values of very different sizes can share a chart. Examples are temperature, humidity, power and CO₂. With more than two axes, each axis gets a title, and its labels take the color of its line, so you can see which axis belongs to which line.

The easiest way is `axes_by_unit: true`: entities with the same unit share an axis automatically. To choose yourself, give an entity `axis: <name>`. In the visual editor, pick "+ New axis" under "Y axis". Then set the side, range and title of each axis under "Axes & colors".

```yaml
type: custom:nightgraph-card
entities:
  - sensor.temperature                       # left axis
  - entity: sensor.humidity
    axis: right
  - entity: sensor.power
    axis: power                              # an extra axis
  - entity: sensor.co2
    axis: co2
y_axes:
  power: { side: left, label: Power, min: 0 }
```

### Theming

The card uses your theme colors. You can also set `--ng-grid-color` and `--ng-tooltip-background`.

## Development

```bash
node build.mjs          # builds dist/ha-nightgraph.js from src/
node test/serve.mjs     # test bench with a simulated Home Assistant at http://localhost:5173/test/
```

The source has no dependencies:

- `src/engine.js`: the canvas renderer
- `src/data.js`: history and statistics fetching and aggregation
- `src/card.js`: the card
- `src/editor.js`: the visual editor

## License

MIT

/* TwoPointArc_KeepLine.jsx | 两点圆弧（保留原线） | ES3 ExtendScript
 * Creates a separate open path from the selected endpoints.
 * Circular arcs are approximated with cubic Beziers of at most 90 degrees.
 */
function toolTwoPointArc() {
  var pointsPerMm = 72 / 25.4;

  function format(value) {
    return String(Math.round(value * 100000) / 100000);
  }

  function buildArc(start, end, chord, height) {
    var ux = (end[0] - start[0]) / chord;
    var uy = (end[1] - start[1]) / chord;
    // The sweep magnitude is twice the magnitude of the endpoint tangent angle.
    var beta = 2 * Math.atan(2 * height / chord);
    var sweep = 2 * Math.abs(beta);
    var count = Math.max(1, Math.ceil(sweep / (Math.PI / 2) - 1e-10));
    var radius = beta === 0 ? Infinity : chord / (2 * Math.abs(Math.sin(beta)));
    var handle = Math.abs(beta) < 1e-10 ? chord / 3 : 4 * radius * Math.tan(sweep / (4 * count)) / 3;
    var points = [];

    for (var i = 0; i <= count; i++) {
      var t = i / count;
      var tangent = beta * (1 - 2 * t);
      var hx = handle * (ux * Math.cos(tangent) - uy * Math.sin(tangent));
      var hy = handle * (uy * Math.cos(tangent) + ux * Math.sin(tangent));
      var anchor = i === 0 ? start : end;

      if (i > 0 && i < count) {
        // Work in chord-local coordinates, including for arcs over 180 degrees.
        var distance = chord * Math.sin(beta * t) / Math.sin(beta);
        var along = distance * Math.cos(beta * (1 - t));
        var normal = distance * Math.sin(beta * (1 - t));
        anchor = [start[0] + ux * along - uy * normal, start[1] + uy * along + ux * normal];
      }
      points.push({
        anchor: anchor,
        left: i === 0 ? anchor : [anchor[0] - hx, anchor[1] - hy],
        right: i === count ? anchor : [anchor[0] + hx, anchor[1] + hy]
      });
    }
    return { points: points, radius: radius, angle: sweep * 180 / Math.PI };
  }

  try {
    if (!app.documents.length) return _jsonError("请先打开 Illustrator 文档。");
    var selection = app.activeDocument.selection;
    if (!selection || selection.length !== 1 || selection[0].typename !== "PathItem") {
      return _jsonError("请选择一条两点开放路径，或用直接选择工具（A）选中同一路径的两个相邻锚点。");
    }
    var source = selection[0];
    if (source.locked || source.hidden || source.guides || source.clipping || !source.editable) {
      return _jsonError("请选择可编辑的普通路径（非参考线或剪切蒙版）。");
    }

    var sourcePoints = source.pathPoints;
    var lastIndex = sourcePoints.length - 1;
    var selected = [];
    if (!source.closed && lastIndex === 1) {
      selected = [0, 1];
    } else if (lastIndex > 1) {
      for (var i = 0; i <= lastIndex; i++) {
        if (sourcePoints[i].selected === PathPointSelection.ANCHORPOINT) selected.push(i);
      }
    }
    var wraps = source.closed && selected[0] === 0 && selected[1] === lastIndex;
    if (selected.length !== 2 || (!wraps && selected[1] !== selected[0] + 1)) {
      return _jsonError("请选择一条两点开放路径，或用直接选择工具（A）选中同一路径的两个相邻锚点。");
    }

    var start = sourcePoints[selected[wraps ? 1 : 0]].anchor;
    var end = sourcePoints[selected[wraps ? 0 : 1]].anchor;
    var dx = end[0] - start[0], dy = end[1] - start[1];
    var chord = Math.sqrt(dx * dx + dy * dy);
    if (chord < 0.0001) return _jsonError("两个端点重合，无法绘制圆弧。");

    return showDialog(source, start, end, chord);
  } catch (error) {
    return _jsonError("两点圆弧失败：" + (error.message || error));
  }

  function showDialog(source, start, end, chord) {
    var dialog = new Window("dialog", "两点圆弧 | 保留原线段");
    dialog.orientation = "column";
    dialog.alignChildren = ["fill", "top"];
    dialog.spacing = 10;
    dialog.margins = 16;
    dialog.add("statictext", undefined, "弦长：" + format(chord / pointsPerMm) + " mm");

    var heightRow = dialog.add("group");
    heightRow.add("statictext", undefined, "弓高 H（mm）：");
    var input = heightRow.add("edittext", undefined, "");
    input.characters = 13;
    var flip = heightRow.add("button", undefined, "反向");
    var slider = dialog.add("slider", undefined, 0, -150, 150);
    slider.preferredSize = [345, 24];
    dialog.add("statictext", undefined, "拖动滑块或输入弓高。输入负数可反向。");

    var presets = dialog.add("group");
    var flat = presets.add("button", undefined, "直线");
    var quarter = presets.add("button", undefined, "90°");
    var half = presets.add("button", undefined, "180°");
    var major = presets.add("button", undefined, "270°");
    var info = dialog.add("statictext", undefined, "");
    info.characters = 48;
    var radius = dialog.add("statictext", undefined, "");
    radius.characters = 48;
    var preview = dialog.add("checkbox", undefined, "实时预览（独立圆弧）");
    preview.value = true;

    var buttons = dialog.add("group");
    buttons.alignment = "right";
    var ok = buttons.add("button", undefined, "确定", { name: "ok" });
    var cancel = buttons.add("button", undefined, "取消", { name: "cancel" });
    dialog.defaultElement = ok;
    dialog.cancelElement = cancel;

    var quarterHeight = chord * (Math.SQRT2 - 1) / 2;
    var height = quarterHeight;
    var arcPath = null, appliedHeight = null, committed = false, updating = false;

    function createPath() {
      var parent = source.parent;
      if (parent.typename !== "GroupItem" && parent.typename !== "Layer") parent = source.layer;
      arcPath = parent.pathItems.add();
      arcPath.name = "Two Point Arc";
      arcPath.filled = false;
      arcPath.stroked = true;
      if (source.stroked) {
        var properties = ["strokeColor", "strokeWidth", "strokeCap", "strokeJoin", "strokeMiterLimit",
          "strokeDashes", "strokeDashOffset", "strokeOverprint", "opacity"];
        for (var i = 0; i < properties.length; i++) {
          try { arcPath[properties[i]] = source[properties[i]]; } catch (unsupportedProperty) {}
        }
      } else {
        var black = new GrayColor();
        black.gray = 100;
        arcPath.strokeColor = black;
        arcPath.strokeWidth = 1;
      }
    }

    function draw(points) {
      appliedHeight = null;
      if (!arcPath) createPath();
      var anchors = [];
      for (var i = 0; i < points.length; i++) anchors.push(points[i].anchor);
      arcPath.setEntirePath(anchors);
      arcPath.closed = false;
      for (var j = 0; j < points.length; j++) {
        var point = arcPath.pathPoints[j];
        point.pointType = j === 0 || j === points.length - 1 ? PointType.CORNER : PointType.SMOOTH;
        point.leftDirection = points[j].left;
        point.rightDirection = points[j].right;
        point.selected = PathPointSelection.NOSELECTION;
      }
      arcPath.filled = false;
      arcPath.selected = false;
      appliedHeight = height;
      app.redraw();
    }

    function removePreview() {
      if (!arcPath) return;
      arcPath.remove();
      arcPath = null;
      appliedHeight = null;
      app.redraw();
    }

    function refresh() {
      if (updating) return;
      updating = true;
      try {
        var result = buildArc(start, end, chord, height);
        info.text = "圆心角：" + format(result.angle) + "°     弧线节点：" + result.points.length;
        radius.text = result.radius === Infinity ? "半径：∞（直线）" : "拟合圆半径：" + format(result.radius / pointsPerMm) + " mm";
        if (!preview.value) removePreview();
        else if (appliedHeight !== height) draw(result.points);
      } finally {
        updating = false;
      }
    }

    function syncSlider() {
      slider.value = Math.max(-150, Math.min(150, 100 * height / chord));
    }

    function setHeight(value) {
      height = value;
      input.text = format(height / pointsPerMm);
      syncSlider();
      refresh();
    }

    function readHeight() {
      var text = input.text.replace(/^\s+|\s+$/g, "").replace(/\u2212/g, "-");
      var value = Number(text) * pointsPerMm;
      if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(text) || !isFinite(value) || Math.abs(value) > 100 * chord) {
        info.text = "请输入有效数字（弓高绝对值不超过弦长的 100 倍）。";
        return false;
      }
      // Preserve the precision of presets while the displayed input is untouched.
      if (text !== format(height / pointsPerMm)) height = value;
      syncSlider();
      refresh();
      return true;
    }

    function safely(action) {
      return function () {
        try { action(); } catch (error) { alert("无法更新圆弧：" + (error.message || error)); }
      };
    }

    function sign() { return height < 0 ? -1 : 1; }
    input.onChanging = input.onChange = safely(readHeight);
    slider.onChanging = slider.onChange = safely(function () { setHeight(chord * slider.value / 100); });
    flip.onClick = safely(function () { if (readHeight()) setHeight(-height); });
    flat.onClick = safely(function () { setHeight(0); });
    quarter.onClick = safely(function () { setHeight(sign() * quarterHeight); });
    half.onClick = safely(function () { setHeight(sign() * chord / 2); });
    major.onClick = safely(function () { setHeight(sign() * chord * (Math.SQRT2 + 1) / 2); });
    preview.onClick = safely(refresh);
    ok.onClick = safely(function () {
      if (!readHeight()) return;
      if (appliedHeight !== height) draw(buildArc(start, end, chord, height).points);
      committed = true;
      dialog.close(1);
    });
    cancel.onClick = function () { dialog.close(0); };

    try {
      setHeight(height);
      input.active = true;
      dialog.center();
      dialog.show();
      return _jsonObject([[committed ? "created" : "cancelled", "b", true]]);
    } finally {
      if (!committed) removePreview();
    }
  }
}

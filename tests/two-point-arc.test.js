const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const sources = ['tools.jsx', 'TwoPointArc_KeepLine.jsx'].map(file =>
  fs.readFileSync(path.join(__dirname, '../jsx', file), 'utf8')
);

function runArc({ anchors, selected = [], closed = false, show, drawError = false } = {}) {
  const paths = [];
  const controls = {};
  const layer = {
    typename: 'Layer',
    pathItems: {
      add() {
        const arc = {
          setEntirePath(anchors) {
            if (drawError) throw new Error('Cannot write points');
            this.pathPoints = Array.from(anchors, anchor => ({ anchor: Array.from(anchor) }));
          },
          remove() { paths.splice(paths.indexOf(this), 1); }
        };
        paths.push(arc);
        return arc;
      }
    }
  };
  const source = {
    typename: 'PathItem', editable: true, stroked: true, strokeWidth: 4, closed, parent: layer,
    pathPoints: (anchors || []).map((anchor, index) => Object.freeze({
      anchor: Object.freeze(anchor), selected: selected.includes(index) ? 'anchor' : 'none'
    }))
  };
  Object.freeze(source.pathPoints);
  Object.freeze(source);
  function control(type, text) {
    return {
      text,
      add(type, _, text) {
        const child = control(type, text);
        controls[text || type] = child;
        return child;
      }
    };
  }
  const context = vm.createContext({
    app: {
      documents: anchors ? [{}] : [],
      activeDocument: { selection: [source] },
      redraw() {}
    },
    PathPointSelection: { ANCHORPOINT: 'anchor', NOSELECTION: 'none' },
    PointType: { CORNER: 'corner', SMOOTH: 'smooth' },
    Window: function () {
      return Object.assign(control('dialog'), {
        center() {},
        close() {},
        show() { show(controls, paths); }
      });
    },
    alert(message) { assert.fail(message); }
  });
  for (const code of sources) vm.runInContext(code, context);
  return { paths, result: JSON.parse(context.toolTwoPointArc()) };
}

test('two-point arc validates the document and adjacent anchor selection before preview', () => {
  assert.match(runArc().result.error, /请先打开/);
  const invalid = runArc({ anchors: [[0, 0], [20, 10], [50, 10]], selected: [0, 2] });
  assert.match(invalid.result.error, /相邻锚点/);
  assert.equal(invalid.paths.length, 0);
  assert.match(runArc({ anchors: [[0, 0], [0, 0]] }).result.error, /端点重合/);
});

test('two-point arc commits one independent styled 270-degree arc with the chosen direction', () => {
  const { paths, result } = runArc({
    anchors: [[20, 10], [120, 10]],
    show(controls, paths) {
      assert.equal(paths.length, 1);
      assert.equal(paths[0].pathPoints.length, 2, 'initial preview is a 90-degree arc');
      controls['270°'].onClick();
      controls['反向'].onClick();
      controls['确定'].onClick();
    }
  });
  assert.deepEqual(result, { created: true });
  assert.equal(paths.length, 1);
  const [arc] = paths;
  assert.equal(arc.closed, false);
  assert.equal(arc.filled, false);
  assert.equal(arc.strokeWidth, 4);
  assert.equal(arc.selected, false);
  assert.equal(arc.pathPoints.length, 4);
  assert.deepEqual(arc.pathPoints[0].anchor, [20, 10]);
  assert.deepEqual(arc.pathPoints[3].anchor, [120, 10]);
  assert.ok(arc.pathPoints.slice(1, 3).every(point => point.anchor[1] < 10));
});

test('cancelling a closed-path preview removes only the new path across preview toggles', () => {
  const { paths, result } = runArc({
    anchors: [[0, 0], [60, 0], [0, 60]], selected: [0, 2], closed: true,
    show(controls, paths) {
      assert.deepEqual(paths[0].pathPoints[0].anchor, [0, 60]);
      assert.deepEqual(paths[0].pathPoints[1].anchor, [0, 0]);
      const preview = controls['实时预览（独立圆弧）'];
      preview.value = false;
      preview.onClick();
      assert.equal(paths.length, 0);
      preview.value = true;
      preview.onClick();
      assert.equal(paths.length, 1);
      controls['取消'].onClick();
    }
  });
  assert.deepEqual(result, { cancelled: true });
  assert.equal(paths.length, 0);
});

test('confirming with preview disabled still creates the requested path', () => {
  const { paths, result } = runArc({
    anchors: [[0, 0], [40, 0]],
    show(controls, paths) {
      const preview = controls['实时预览（独立圆弧）'];
      preview.value = false;
      preview.onClick();
      controls['180°'].onClick();
      assert.equal(paths.length, 0);
      controls['确定'].onClick();
    }
  });
  assert.deepEqual(result, { created: true });
  assert.equal(paths.length, 1);
  assert.equal(paths[0].pathPoints.length, 3);
});

test('a failed initial draw removes the partially created preview', () => {
  const { paths, result } = runArc({ anchors: [[0, 0], [40, 0]], drawError: true });
  assert.match(result.error, /Cannot write points/);
  assert.equal(paths.length, 0);
});

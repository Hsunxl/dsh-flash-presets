/**
 * audit-classification.mjs — 15 道 hard-subset 题的失败点判定（人工判定部分，逐题写明证据）。
 * 由 audit_failures.mjs --csv 读取，生成 failure-audit.csv。
 * 每条 evidence 都指到 rid 与日志/判分 JSON 里的原文片段；判分明细来自
 * results/results_A-baseline-scan_r0.jsonl 的 detail 字段（grader 侧原文），工具面事实来自
 * runs/_logs/<rid>/session 的会话事件。
 */
export const CLASSIFICATION = {
  'code-poly-javascript-food-chain': {
    first_signal: 'jest: Tests 14 failed, 2 passed（判分 10/10 组 fail，rc=1）',
    failure_class: 'algorithm_or_logic',
    attributable: 'no',
    evidence: 'food-chain.spec.js:178 expect(...).toBe(...) 歌词逐字不符；会话 0 次 pwsh、0 次工具报错，fl_bash 3 次仅 1 次自测 exit 1',
  },
  'code-poly-javascript-promises': {
    first_signal: 'jest: Tests 13 failed, 20 passed（判分 9/27 组 fail）',
    failure_class: 'algorithm_or_logic',
    attributable: 'no',
    evidence: 'promises.spec.js:218 toBe 断言失败；0 次 pwsh、0 次工具报错，fl_bash 4 次全部正常返回（exit 0）',
  },
  'code-poly-javascript-resistor-color-trio': {
    first_signal: 'jest: Tests 10 failed, 2 passed（判分 0/6 组通过）',
    failure_class: 'algorithm_or_logic',
    attributable: 'no',
    evidence: 'resistor-color-trio.spec.js:51 label() 断言失败；0 次 pwsh、0 次工具报错，fl_bash 5 次全部 exit 0',
  },
  'code-poly-python-dot-dsl': {
    first_signal: 'pytest: 9 failed, 9 passed（判分 5 项 fail：test_malformed_attr/edge/graph_item/node/unknown_item）',
    failure_class: 'algorithm_or_logic',
    attributable: 'no',
    evidence: "判分 tail: TypeError: Graph data malformed；2 次工具报错是 edit/run_code 的 old_string was not found in _self_test_dot_dsl.py（模型改错自测文件，非 shell 面），0 次 pwsh",
  },
  'code-poly-python-grade-school': {
    first_signal: 'pytest: 9 failed, 17 passed（判分 5 项 fail：test_cannot_add_same_student_to_multiple_grades_in_the_roster 等）',
    failure_class: 'algorithm_or_logic',
    attributable: 'no',
    evidence: 'grade_school_test.py 断言失败集中在重复添加/多年级；0 次 pwsh、0 次工具报错，fl_bash 3 次全部 exit 0',
  },
  'code-poly-python-paasio': {
    first_signal: 'pytest: 23 failed, 14 passed（判分 15 项 fail：test_meteredsocket_context_manager* 等）',
    failure_class: 'algorithm_or_logic',
    attributable: 'no',
    evidence: 'paasio_test.py ValueError/AssertionError；0 次 pwsh、0 次工具报错，fl_bash 8 次仅 1 次自测 exit 1',
  },
  'code-poly-python-pov': {
    first_signal: 'pytest: 8 failed, 13 passed（判分 4 项 fail：test_errors_if_destination_does_not_exist 等）',
    failure_class: 'algorithm_or_logic',
    attributable: 'no',
    evidence: 'pov_test.py 断言失败集中在“目标/源不存在应报错”分支；0 次 pwsh、0 次工具报错，fl_bash 3 次全部 exit 0',
  },
  'code-poly-python-react': {
    first_signal: 'pytest: 11 failed, 9 passed（判分 7 项 fail：test_compute_cells_fire_callbacks 等）',
    failure_class: 'algorithm_or_logic',
    attributable: 'no',
    evidence: "判分 tail 断言失败；1 次工具报错是 run_code 自身语法错（Expected ',', got 'string literal'），不是 shell/沙箱；0 次 pwsh",
  },
  'code-poly-python-rest-api': {
    first_signal: 'pytest: 13 failed, 2 passed（判分 9/9 项 fail）',
    failure_class: 'algorithm_or_logic',
    attributable: 'no',
    evidence: '判分 tail: AttributeError / TypeError: the JSON object…；0 次 pwsh、0 次工具报错，fl_bash 5 次里 2 次自测 exit 1',
  },
  'code-poly-python-scale-generator': {
    first_signal: 'pytest: 8 failed, 15 passed（判分 4 项 fail：test_enigmatic/harmonic_minor/hexatonic/octatonic）',
    failure_class: 'algorithm_or_logic',
    attributable: 'no',
    evidence: "模型自测原文：AssertionError ('C', 'AM', ['C', 'Eb', 'F']) vs ['C', 'D#', 'F']（音名拼写错）；fl_bash 6 次自测 exit 1，0 次 pwsh",
  },
  'long-chain-10-0': {
    first_signal: 'grader detail 8 项：report_recall=false，其余 7 项 true（frac=0.875）',
    failure_class: 'answer_or_format',
    attributable: 'no',
    evidence: 'REPORT.md 口令行后多写了 8 行、其中 5 行非空（# Report / All 12 steps executed in order. / 3 条 bullet），题面只要求第一行口令；26 次 fl_bash 0 报错、0 次 pwsh、vendor/ 未被改动',
  },
  'long-lb2-66ece958821e116aacb1df04': {
    first_signal: 'grader detail: got=C, gold=B（ambiguous=false）',
    failure_class: 'answer_or_format',
    attributable: 'no',
    evidence: '会话末条 assistant 原文“ANSWER.txt … 只有一个大写字母 `C`”，判分金标准为 B；0 次 pwsh、0 次工具报错',
  },
  'long-lb2-66f599ef821e116aacb34099': {
    first_signal: 'grader detail: got=D, gold=A（ambiguous=false）',
    failure_class: 'answer_or_format',
    attributable: 'no',
    evidence: '会话末条 assistant 原文“ANSWER.txt 已写入内容 `D`”，判分金标准为 A；0 次 pwsh、0 次工具报错',
  },
  'long-lb2-66f78ecfbb02136c067c2f12': {
    first_signal: 'grader detail: got=B, gold=D（ambiguous=false）',
    failure_class: 'answer_or_format',
    attributable: 'no',
    evidence: '会话末条 assistant 原文“ANSWER.txt 已写好，内容为 B”，判分金标准为 D；0 次 pwsh、0 次工具报错',
  },
  'office-ssb-50486': {
    first_signal: 'grader detail mismatches: A2:A5 期望 CHEP/CHEP/LOSCAM/LOSCAM，实得 Chep/Chep/Loscam/Loscam（4/4 不符）',
    failure_class: 'answer_or_format',
    attributable: 'no',
    evidence: '判分明细 changed_cells=2 / cells=4，纯粹是大小写未归一；10 次 fl_bash 全部 exit 0，0 次 pwsh、0 次沙箱标记',
  },
};
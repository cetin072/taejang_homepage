(function(root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.TaejangAttendanceRosterSort = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function() {
  'use strict';

  // Matches the existing public.positions hierarchy; do not infer a job
  // title from the employee's login role or name.
  const positionCodes = [
    'ceo', 'operations_manager', 'system_super_admin', 'department_lead',
    'general_field_lead', 'task_field_lead', 'field_manager', 'staff',
    'general_worker', 'work_assistant', 'external_guide'
  ];
  const knownRanks = new Map(positionCodes.map((code, index) => [code, (index + 1) * 10]));
  knownRanks.set('intern', 95);
  const korean = new Intl.Collator('ko-KR', { numeric: true });
  const workGroups = [
    ['remote', '자택근무'], ['full_day', '종일근무'],
    ['morning', '오전반'], ['afternoon', '오후반'], ['unassigned', '근무반 미지정']
  ];

  function positionOrders(context) {
    const positions = new Map((Array.isArray(context?.positions) ? context.positions : [])
      .filter(position => position?.id)
      .map(position => [
        String(position.id),
        Number.isFinite(position.sort_order) ? position.sort_order : knownRanks.get(position.code)
      ]));
    const orders = new Map();
    for (const employee of Array.isArray(context?.employees) ? context.employees : []) {
      const rank = positions.get(String(employee.position_id));
      if (employee.id && Number.isFinite(rank)) orders.set(String(employee.id), rank);
    }
    return orders;
  }

  function sortRows(rows, orders = new Map()) {
    const rank = row => {
      const fromContext = orders.get(String(row.employee_uuid));
      const value = Number.isFinite(fromContext) ? fromContext : row.position_order;
      return Number.isFinite(value) ? value : Number.POSITIVE_INFINITY;
    };
    return (Array.isArray(rows) ? rows : []).slice().sort((a, b) => {
      const first = rank(a), second = rank(b);
      if (first !== second) return first < second ? -1 : 1;
      if (a.hired_on || b.hired_on) {
        const byDate = (a.hired_on || '9999-12-31').localeCompare(b.hired_on || '9999-12-31');
        if (byDate) return byDate;
        if (a.hired_on) return korean.compare(a.employee_id || '', b.employee_id || '')
          || korean.compare(a.employee_uuid || '', b.employee_uuid || '');
      }
      return korean.compare(a.display_name || '\uffff', b.display_name || '\uffff')
        || korean.compare(a.employee_id || '', b.employee_id || '')
        || String(a.employee_uuid || '').localeCompare(String(b.employee_uuid || ''));
    });
  }

  function groupRows(items, getRow = row => row) {
    const groups = new Map(workGroups.map(([key, label]) => [key, { label, rows: [] }]));
    for (const item of items) {
      const row = getRow(item);
      // Older attendance responses can still use a visible, explicitly named work group.
      const key = row.roster_group ?? workGroups.find(([, label]) => row.groups?.includes(label))?.[0];
      (groups.get(key) || groups.get('unassigned')).rows.push(item);
    }
    return [...groups.values()].filter(group => group.rows.length);
  }

  return Object.freeze({ positionOrders, sortRows, groupRows });
});

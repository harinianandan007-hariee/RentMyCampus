import * as XLSX from 'xlsx';

export function exportRowsToExcel(rows: Record<string, unknown>[], filename: string, sheetName = 'Records') {
  const safeRows = rows.length > 0 ? rows : [{ message: 'No database records present at export time' }];
  const worksheet = XLSX.utils.json_to_sheet(safeRows);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, sheetName.slice(0, 31));
  XLSX.writeFile(workbook, `${filename}_${new Date().toISOString().slice(0, 10)}.xlsx`);
}

export function exportRowsToCsv(rows: Record<string, unknown>[], filename: string) {
  const safeRows = rows.length > 0 ? rows : [{ message: 'No database records present at export time' }];
  const worksheet = XLSX.utils.json_to_sheet(safeRows);
  const csv = XLSX.utils.sheet_to_csv(worksheet);
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${filename}_${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

// Label-name helpers shared by the Gmail layer and the label screens.
//
// "라벨 정리" reorders labels by prefixing each path segment with a number
// ("Correo/처리됨" becomes "Correo/02_처리됨"). Matching a label by its literal
// name would then create a duplicate the moment it is reordered, so names are
// compared with that prefix removed.
//
// Only a 2-3 digit prefix counts: that is all "라벨 정리" ever writes, and it
// leaves real names such as "2024_Reports" or "1_Inbox" untouched.
const ORDER_PREFIX = /^\d{2,3}_/;

export function stripOrderPrefix(segment: string): string {
  return segment.replace(ORDER_PREFIX, "");
}

export function normalizeLabelName(name: string): string {
  return name.split("/").map(stripOrderPrefix).join("/").toLowerCase();
}

export function findLabelByLogicalName<T extends { name: string }>(labels: T[], logicalName: string): T | undefined {
  const target = normalizeLabelName(logicalName);
  return labels.find((l) => normalizeLabelName(l.name) === target);
}

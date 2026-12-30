export async function save(): Promise<void> {}

export function caller(): void {
  save()
}

export function misused(): void {
  if (save()) return
}

export async function awaitsValue(): Promise<number> {
  return await 1
}

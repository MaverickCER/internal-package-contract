export async function save(): Promise<void> {}

export async function caller(): Promise<void> {
  await save()
}

export function returns(): Promise<void> {
  return save()
}

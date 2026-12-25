// Database mein coins 1/100 units ke integer mein rehte hain (100.50 -> 10050),
// taaki decimal jodne par galti na aaye. API mein normal number jaata hai.
export const toMinor = (n) => Math.round(n * 100)
export const fromMinor = (n) => n / 100

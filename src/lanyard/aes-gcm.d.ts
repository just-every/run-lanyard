declare module '*modules/operator-auth/identity/oidc/aes-gcm.mjs' {
 export const utf8:TextEncoder
 export function encode(bytes:Uint8Array):string
 export function encryptJson(key:CryptoKey,aad:string,value:unknown):Promise<{iv:string;ciphertext:string}>
 export function decryptJson<T>(key:CryptoKey,aad:string,value:{iv:string;ciphertext:string}):Promise<T>
}

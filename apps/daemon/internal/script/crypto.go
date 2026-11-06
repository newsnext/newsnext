package script

import (
	"crypto/hmac"
	"crypto/md5"
	"crypto/sha1"
	"crypto/sha256"
	"crypto/sha512"
	"fmt"
	"hash"
	"strings"
)

func hashFactory(algorithm string) (func() hash.Hash, error) {
	switch strings.ReplaceAll(strings.ToUpper(algorithm), "-", "") {
	case "MD5":
		return md5.New, nil
	case "SHA1":
		return sha1.New, nil
	case "SHA224":
		return sha256.New224, nil
	case "SHA256":
		return sha256.New, nil
	case "SHA384":
		return sha512.New384, nil
	case "SHA512":
		return sha512.New, nil
	case "SHA512224":
		return sha512.New512_224, nil
	case "SHA512256":
		return sha512.New512_256, nil
	}
	return nil, fmt.Errorf("Unsupported digest algorithm %s", algorithm)
}
func digest(algorithm string, data, key []byte) ([]byte, error) {
	factory, err := hashFactory(algorithm)
	if err != nil {
		return nil, err
	}
	h := factory()
	if key != nil {
		h = hmac.New(factory, key)
	}
	h.Write(data)
	return h.Sum(nil), nil
}

const cryptoModule = `
import {Buffer} from 'node:buffer';
const bytes=(value,encoding)=>typeof value==='string'?Buffer.from(value,encoding):Buffer.from(value);
function makeHash(algorithm,key){let chunks=[],finished=false;const state={update(value,encoding){if(finished)throw new Error('Digest already called');chunks.push(bytes(value,encoding));return state},digest(encoding){if(finished)throw new Error('Digest already called');finished=true;const data=Buffer.concat(chunks);chunks=[];const result=Buffer.from(key===undefined?__newsnextHost.digest(algorithm,data):__newsnextHost.hmac(algorithm,data,key));return encoding?result.toString(encoding):result},copy(){if(finished)throw new Error('Digest already called');const copy=makeHash(algorithm,key);for(const chunk of chunks)copy.update(chunk);return copy}};return state}
export const createHash=algorithm=>makeHash(algorithm);
export const createHmac=(algorithm,key)=>makeHash(algorithm,bytes(key));
export const randomUUID=()=>globalThis.crypto.randomUUID();
export function randomFillSync(buffer,offset=0,size=buffer.byteLength-offset){const data=new Uint8Array(buffer.buffer??buffer,buffer.byteOffset??0,buffer.byteLength);if(!Number.isInteger(offset)||!Number.isInteger(size)||offset<0||size<0||offset+size>data.byteLength)throw new RangeError('Invalid random byte range');for(let index=offset;index<offset+size;index+=65536){const count=Math.min(65536,offset+size-index);data.set(__newsnextHost.random(count),index)}return buffer}
export function randomBytes(size,callback){try{if(!Number.isInteger(size)||size<0||size>16777216)throw new RangeError('Random buffer exceeds 16 MiB');const result=randomFillSync(Buffer.alloc(size));if(callback){queueMicrotask(()=>callback(null,result));return}return result}catch(error){if(callback){queueMicrotask(()=>callback(error));return}throw error}}
export const timingSafeEqual=(left,right)=>__newsnextHost.timingSafeEqual(bytes(left),bytes(right));
export const webcrypto=globalThis.crypto;
export default {createHash,createHmac,randomBytes,randomFillSync,randomUUID,timingSafeEqual,webcrypto};
`

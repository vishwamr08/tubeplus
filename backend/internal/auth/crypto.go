package auth

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"io"
	"strings"
)

const tokenCipherPrefix = "enc:v1:"

// DeriveTokenKey derives a 32-byte AES-256 key from an arbitrary secret string.
func DeriveTokenKey(secret string) []byte {
	sum := sha256.Sum256([]byte(secret))
	out := make([]byte, len(sum))
	copy(out, sum[:])
	return out
}

// EncryptToken encrypts a non-empty OAuth payload using AES-256-GCM.
func EncryptToken(key []byte, plaintext string) (string, error) {
	if plaintext == "" {
		return "", nil
	}
	if len(key) != 32 {
		return "", errors.New("invalid encryption key length")
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return "", err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return "", err
	}
	nonce := make([]byte, gcm.NonceSize())
	if _, err := io.ReadFull(rand.Reader, nonce); err != nil {
		return "", err
	}
	sealed := gcm.Seal(nonce, nonce, []byte(plaintext), nil)
	return tokenCipherPrefix + base64.StdEncoding.EncodeToString(sealed), nil
}

// DecryptToken decrypts an enc:v1: payload, passing through legacy plaintext values unchanged.
func DecryptToken(key []byte, stored string) (string, error) {
	if stored == "" || !strings.HasPrefix(stored, tokenCipherPrefix) {
		return stored, nil
	}
	if len(key) != 32 {
		return "", errors.New("invalid encryption key length")
	}
	raw, err := base64.StdEncoding.DecodeString(strings.TrimPrefix(stored, tokenCipherPrefix))
	if err != nil {
		return "", err
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return "", err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return "", err
	}
	if len(raw) < gcm.NonceSize() {
		return "", errors.New("ciphertext too short")
	}
	nonce, ciphertext := raw[:gcm.NonceSize()], raw[gcm.NonceSize():]
	plain, err := gcm.Open(nil, nonce, ciphertext, nil)
	if err != nil {
		return "", err
	}
	return string(plain), nil
}

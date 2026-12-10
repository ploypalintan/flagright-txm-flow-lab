#!/usr/bin/env bash
# Walks through the integration order against the local mock.
# Start the server first:  python -m flagright_mock.server
set -euo pipefail
BASE="${BASE:-http://127.0.0.1:8080}"
KEY="x-api-key: demo-not-a-real-key"
JSON="Content-Type: application/json"
NOW=$(( $(date +%s) * 1000 ))

echo "1) Create the sending customer (consumer) and receiving customer (business)"
curl -s -X POST "$BASE/consumer/users" -H "$KEY" -H "$JSON" \
  -d '{"userId":"alice","name":"Alice Tan"}'; echo
curl -s -X POST "$BASE/business/users" -H "$KEY" -H "$JSON" \
  -d '{"userId":"acme","name":"Acme Trading Pte Ltd"}'; echo

echo; echo "2) Verify a normal payment -> expect ALLOW"
curl -s -X POST "$BASE/transactions" -H "$KEY" -H "$JSON" -d "{
  \"transactionId\":\"demo-1\",\"type\":\"TRANSFER\",\"timestamp\":$NOW,
  \"originUserId\":\"alice\",\"destinationUserId\":\"acme\",
  \"originAmountDetails\":{\"transactionAmount\":450,\"transactionCurrency\":\"SGD\"}}"; echo

echo; echo "3) Verify a large payment to a high-risk country -> expect FLAG with an alert"
curl -s -X POST "$BASE/transactions" -H "$KEY" -H "$JSON" -d "{
  \"transactionId\":\"demo-2\",\"type\":\"TRANSFER\",\"timestamp\":$((NOW+1000)),
  \"originUserId\":\"alice\",\"destinationUserId\":\"acme\",
  \"originAmountDetails\":{\"transactionAmount\":14000,\"transactionCurrency\":\"SGD\"},
  \"destinationAmountDetails\":{\"country\":\"KP\"}}"; echo

echo; echo "4) List alerts (the analyst's queue)"
curl -s "$BASE/management/alerts" -H "$KEY"; echo

echo; echo "5) Analyst closes alert A-1 as a true positive"
curl -s -X PATCH "$BASE/management/alerts/A-1" -H "$KEY" -H "$JSON" \
  -d '{"outcome":"TRUE_POSITIVE"}'; echo

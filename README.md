# Gateway Lab — Gateway API + Envoy Gateway no kind

## 1. Build e carga das imagens no kind
```bash
docker build -t lab-backend:latest backend/
docker build -t lab-frontend:latest frontend/
kind load docker-image lab-backend:latest lab-frontend:latest   # --name <cluster> se não for "kind"
```

## 2. Instalar o Envoy Gateway (inclui os CRDs da Gateway API)
```bash
helm install eg oci://docker.io/envoyproxy/gateway-helm --version v1.4.0 -n envoy-gateway-system --create-namespace
kubectl wait -n envoy-gateway-system deploy/envoy-gateway --for=condition=Available --timeout=5m
```

## 3. Aplicar
```bash
kubectl apply -f manifests/00-namespace.yaml -f manifests/10-apps.yaml -f manifests/20-gateway.yaml -f manifests/30-routes.yaml
kubectl apply -f manifests/40-envoy-policies.yaml     # políticas Envoy
kubectl apply -f manifests/50-networkpolicies.yaml    # isolamento de rede
```

## 4. Acessar
kind não tem LoadBalancer. Opções: `cloud-provider-kind` (dá IP ao Service) ou port-forward:
```bash
SVC=$(kubectl get svc -n envoy-gateway-system -l gateway.envoyproxy.io/owning-gateway-name=lab-gw -o name)
kubectl -n envoy-gateway-system port-forward $SVC 8888:80
echo "127.0.0.1 lab.local" | sudo tee -a /etc/hosts
```
Abra http://lab.local:8888

## 5. Exercícios
| Teste | Comando | Esperado |
|---|---|---|
| Balanceamento entre pods/nodes | `for i in $(seq 10); do curl -s lab.local:8888/api/info \| jq -r '.pod+" "+.node'; done` | pods variados |
| Split 90/10 | `for i in $(seq 50); do curl -sI lab.local:8888/api/info \| grep x-backend-version; done \| sort \| uniq -c` | ~45 v1 / ~5 v2 |
| Canário por header | `curl -H 'x-canary: true' lab.local:8888/api/info` | v2 |
| Rewrite | `curl lab.local:8888/api/v2/info` | v2 |
| Timeout | `curl -i lab.local:8888/api/delay/3000` | 504 |
| Redirect | `curl -i lab.local:8888/old` | 301 |
| Header injetado | `curl lab.local:8888/api/headers` | `x-via-gateway: envoy` |
| Rate limit | `for i in $(seq 8); do curl -s -o /dev/null -w '%{http_code}\n' lab.local:8888/api/users; done` | 429 após 5 |
| Retry | `for i in $(seq 20); do curl -s -o /dev/null -w '%{http_code}\n' 'lab.local:8888/api/flaky?rate=0.5'; done` | quase só 200 |
| Circuit breaker | `hey -n 200 -c 50 'http://lab.local:8888/api/cpu?ms=500'` | alguns 503 |
| API key no gateway | `curl -i lab.local:8888/api/secure` / com `-H 'x-api-key: lab-secret'` | 401 / 200 |
| CORS preflight | `curl -i -X OPTIONS -H 'Origin: http://lab.local' -H 'Access-Control-Request-Method: POST' lab.local:8888/api/secure` | headers CORS |
| Readiness | `kubectl exec -n lab deploy/backend-v1 -- wget -qO- --post-data= 'localhost:8080/api/admin/ready?value=false'` | pod sai do pool |
| NetworkPolicy | `kubectl run t --rm -it -n lab --image=busybox -- wget -qO- -T3 backend:8080/api/info` | timeout |
| SSE/streaming | `curl -N lab.local:8888/api/stream?n=5` | 1 evento/s |

## Rotas do backend
`/api/info` `/api/healthz` `/api/readyz` `/api/echo` (qualquer método) `/api/headers` `/api/ip`
`/api/status/{code}` `/api/delay/{ms}` `/api/flaky?rate=` `/api/cpu?ms=` `/api/large?kb=` `/api/stream?n=`
`/api/secure` (x-api-key ou Bearer) `/api/redirect?to=` `/api/users` CRUD `/api/users/{id}` `POST /api/admin/ready?value=`

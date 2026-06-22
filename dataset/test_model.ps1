$models = @("automata-engine:latest", "automata-qwen:latest")
$ollamaUrl = "http://localhost:11434/api/generate"

$systemPrompt = "You are an expert in automata theory. When given a formal language description, respond ONLY in JSON with this schema: {`"language`": `"..`", `"regex`": `"..`", `"accepted_examples`": [`"..`"], `"rejected_examples`": [`"..`"], `"reasoning`": [`"..`"]}"

$testQuestions = @(
    @{ category = "prefix";       prompt = "L = {w in {a,b}* | w starts with ab}. Provide regex, accepted_examples, rejected_examples, reasoning."; expected_regex = "ab(a|b)*" },
    @{ category = "suffix";       prompt = "L = {w in {a,b}* | w ends with ba}. Provide regex, accepted_examples, rejected_examples, reasoning.";   expected_regex = "(a|b)*ba" },
    @{ category = "contains";     prompt = "L = {w in {a,b}* | w contains aba as a substring}. Provide regex, accepted_examples, rejected_examples, reasoning."; expected_regex = "(a|b)*aba(a|b)*" },
    @{ category = "even_a";       prompt = "L = {w in {a,b}* | w has an even number of a's}. Provide regex, accepted_examples, rejected_examples, reasoning."; expected_regex = "(b|(ab*a))*" },
    @{ category = "exact_length"; prompt = "L = {w in {a,b}* | |w|=3, exactly length 3}. Provide regex, accepted_examples, rejected_examples, reasoning."; expected_regex = "(a|b)(a|b)(a|b)" }
)

Write-Host ""
Write-Host "=================================================="
Write-Host "   AUTOMATA AI MODEL TEST SUITE"
Write-Host "   Format: final_automata_dataset.json"
Write-Host "=================================================="
Write-Host ""

Write-Host "--- Registered Ollama Models ---"
ollama list
Write-Host ""

foreach ($model in $models) {
    Write-Host "=================================================="
    Write-Host "  MODEL: $model"
    Write-Host "=================================================="

    $passCount = 0
    $failCount = 0

    foreach ($test in $testQuestions) {
        Write-Host ""
        Write-Host "  [TEST] Category: $($test.category)"
        Write-Host "  Prompt: $($test.prompt)"

        $bodyObj = @{
            model  = $model
            system = $systemPrompt
            prompt = $test.prompt
            stream = $false
            options = @{ temperature = 0.1; num_predict = 512 }
        }
        $body = $bodyObj | ConvertTo-Json -Depth 5

        try {
            $start    = Get-Date
            $response = Invoke-RestMethod -Uri $ollamaUrl -Method POST -Body $body -ContentType "application/json" -TimeoutSec 120
            $elapsed  = [Math]::Round(((Get-Date) - $start).TotalSeconds, 1)

            $raw = $response.response.Trim()

            $jsonStart = $raw.IndexOf('{')
            $jsonEnd   = $raw.LastIndexOf('}')
            $isJson    = $false
            $parsed    = $null

            if ($jsonStart -ge 0 -and $jsonEnd -ge 0) {
                $jsonStr = $raw.Substring($jsonStart, $jsonEnd - $jsonStart + 1)
                try { $parsed = $jsonStr | ConvertFrom-Json; $isJson = $true } catch { }
            }

            $hasRegex    = $isJson -and ($null -ne $parsed.regex)
            $hasAccepted = $isJson -and ($null -ne $parsed.accepted_examples)
            $hasRejected = $isJson -and ($null -ne $parsed.rejected_examples)
            $hasReason   = $isJson -and ($null -ne $parsed.reasoning)
            $regexMatch  = $hasRegex -and ($parsed.regex.Trim() -eq $test.expected_regex)

            if ($isJson -and $hasRegex -and $hasAccepted -and $hasRejected) {
                $passCount++
                Write-Host "  Result:  PASS  (${elapsed}s)"
            } else {
                $failCount++
                Write-Host "  Result:  FAIL  (${elapsed}s)"
            }

            Write-Host "  JSON: $isJson | regex: $hasRegex | accepted: $hasAccepted | rejected: $hasRejected | reasoning: $hasReason"

            if ($hasRegex) {
                Write-Host "  Got regex:      $($parsed.regex)"
                Write-Host "  Expected regex: $($test.expected_regex)"
                if ($regexMatch) { Write-Host "  Regex MATCHES!" } else { Write-Host "  Regex DIFFERS (may still be equivalent)" }
            }

            if (-not $isJson) {
                $preview = if ($raw.Length -gt 400) { $raw.Substring(0,400) } else { $raw }
                Write-Host "  RAW RESPONSE: $preview"
            }
        }
        catch {
            $failCount++
            Write-Host "  Result:  ERROR - $($_.Exception.Message)"
        }
    }

    Write-Host ""
    Write-Host "  -- SUMMARY: $model --"
    Write-Host "  PASS: $passCount / $($testQuestions.Count)"
    Write-Host "  FAIL: $failCount / $($testQuestions.Count)"
    $pct = [Math]::Round(($passCount / $testQuestions.Count) * 100, 1)
    Write-Host "  Score: $pct%"
    Write-Host ""
}

Write-Host "=================================================="
Write-Host "  TEST COMPLETE"
Write-Host "=================================================="

import SwiftUI

public enum SVGPathParser {
    public static func parse(_ d: String, scale: CGFloat = 1.0) -> Path {
        var path = Path()
        let tokens = tokenize(d)
        var idx = 0
        var current = CGPoint.zero
        var subpathStart = CGPoint.zero
        var lastControl: CGPoint?
        var lastCommand: Character = " "
        var currentCmd: Character = " "

        func hasNextNumber() -> Bool {
            guard idx < tokens.count else { return false }
            if case .number = tokens[idx] { return true }
            return false
        }

        func nextFloat() -> CGFloat? {
            guard idx < tokens.count, case .number(let val) = tokens[idx] else { return nil }
            idx += 1
            return CGFloat(val) * scale
        }

        while idx < tokens.count {
            if case .command(let cmd) = tokens[idx] {
                currentCmd = cmd
                idx += 1
            }

            switch currentCmd {
            case "M", "m":
                let isRel = currentCmd == "m"
                var firstPoint = true
                while hasNextNumber(), let x = nextFloat(), let y = nextFloat() {
                    let pt = isRel ? CGPoint(x: current.x + x, y: current.y + y) : CGPoint(x: x, y: y)
                    if firstPoint {
                        path.move(to: pt)
                        subpathStart = pt
                        firstPoint = false
                        // Implicit subsequent pairs act as L / l
                        currentCmd = isRel ? "l" : "L"
                    } else {
                        path.addLine(to: pt)
                    }
                    current = pt
                    lastControl = nil
                }
            case "L", "l":
                let isRel = currentCmd == "l"
                while hasNextNumber(), let x = nextFloat(), let y = nextFloat() {
                    let pt = isRel ? CGPoint(x: current.x + x, y: current.y + y) : CGPoint(x: x, y: y)
                    path.addLine(to: pt)
                    current = pt
                    lastControl = nil
                }
            case "H", "h":
                let isRel = currentCmd == "h"
                while hasNextNumber(), let x = nextFloat() {
                    let pt = CGPoint(x: isRel ? current.x + x : x, y: current.y)
                    path.addLine(to: pt)
                    current = pt
                    lastControl = nil
                }
            case "V", "v":
                let isRel = currentCmd == "v"
                while hasNextNumber(), let y = nextFloat() {
                    let pt = CGPoint(x: current.x, y: isRel ? current.y + y : y)
                    path.addLine(to: pt)
                    current = pt
                    lastControl = nil
                }
            case "C", "c":
                let isRel = currentCmd == "c"
                while hasNextNumber(),
                      let x1 = nextFloat(), let y1 = nextFloat(),
                      let x2 = nextFloat(), let y2 = nextFloat(),
                      let x = nextFloat(), let y = nextFloat() {
                    let c1 = isRel ? CGPoint(x: current.x + x1, y: current.y + y1) : CGPoint(x: x1, y: y1)
                    let c2 = isRel ? CGPoint(x: current.x + x2, y: current.y + y2) : CGPoint(x: x2, y: y2)
                    let end = isRel ? CGPoint(x: current.x + x, y: current.y + y) : CGPoint(x: x, y: y)
                    path.addCurve(to: end, control1: c1, control2: c2)
                    lastControl = c2
                    current = end
                }
            case "S", "s":
                let isRel = currentCmd == "s"
                while hasNextNumber(),
                      let x2 = nextFloat(), let y2 = nextFloat(),
                      let x = nextFloat(), let y = nextFloat() {
                    let c1: CGPoint
                    if let lc = lastControl, "CcSs".contains(lastCommand) {
                        c1 = CGPoint(x: 2 * current.x - lc.x, y: 2 * current.y - lc.y)
                    } else {
                        c1 = current
                    }
                    let c2 = isRel ? CGPoint(x: current.x + x2, y: current.y + y2) : CGPoint(x: x2, y: y2)
                    let end = isRel ? CGPoint(x: current.x + x, y: current.y + y) : CGPoint(x: x, y: y)
                    path.addCurve(to: end, control1: c1, control2: c2)
                    lastControl = c2
                    current = end
                }
            case "Q", "q":
                let isRel = currentCmd == "q"
                while hasNextNumber(),
                      let x1 = nextFloat(), let y1 = nextFloat(),
                      let x = nextFloat(), let y = nextFloat() {
                    let c1 = isRel ? CGPoint(x: current.x + x1, y: current.y + y1) : CGPoint(x: x1, y: y1)
                    let end = isRel ? CGPoint(x: current.x + x, y: current.y + y) : CGPoint(x: x, y: y)
                    path.addQuadCurve(to: end, control: c1)
                    lastControl = c1
                    current = end
                }
            case "Z", "z":
                path.closeSubpath()
                current = subpathStart
                lastControl = nil
            default:
                idx += 1
            }

            lastCommand = currentCmd
        }

        return path
    }

    private enum Token {
        case command(Character)
        case number(Double)
    }

    private static func tokenize(_ d: String) -> [Token] {
        var tokens: [Token] = []
        let chars = Array(d)
        var i = 0
        let n = chars.count

        while i < n {
            let ch = chars[i]
            if ch.isWhitespace || ch == "," {
                i += 1
                continue
            }
            if ch.isLetter && ch != "e" && ch != "E" {
                tokens.append(.command(ch))
                i += 1
                continue
            }

            var start = i
            if chars[i] == "+" || chars[i] == "-" {
                i += 1
            }
            var seenDot = false
            var seenExp = false
            while i < n {
                let c = chars[i]
                if c.isNumber {
                    i += 1
                } else if c == "." && !seenDot && !seenExp {
                    seenDot = true
                    i += 1
                } else if (c == "e" || c == "E") && !seenExp {
                    seenExp = true
                    i += 1
                    if i < n && (chars[i] == "+" || chars[i] == "-") {
                        i += 1
                    }
                } else {
                    break
                }
            }
            if i > start, let num = Double(String(chars[start..<i])) {
                tokens.append(.number(num))
            } else if i == start {
                i += 1
            }
        }
        return tokens
    }
}
